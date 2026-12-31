import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { CourierDirection, Prisma } from '@naamsaathi/db';
import { ADDRESS_STAGES, CARRIERS, carrierUrl, COLLECT_STAGE, type CarrierKey, type CourierInput } from '@naamsaathi/shared';
import { PrismaService } from '../core/prisma.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { assertConsent, caseOf, tellCaseLawyer } from './case-access.js';
import { lockOrder, type Tx } from './progress.js';

type Who = { id: string; role: 'CUSTOMER' | 'LAWYER' };
const notFound = (code = 'ORDER_NOT_FOUND', message = 'Order not found.') => new NotFoundException({ code, message });
const conflict = (code: string, message: string) => new ConflictException({ code, message });

export const COURIER_SELECT = { id: true, direction: true, carrier: true, carrierName: true, trackingNo: true, sentOn: true, createdByRole: true, receivedAt: true } satisfies Prisma.OrderCourierSelect;
type CourierRow = Prisma.OrderCourierGetPayload<{ select: typeof COURIER_SELECT }>;

export const presentCourier = (c: CourierRow) => ({
  id: c.id,
  direction: c.direction,
  carrier: c.carrier,
  carrierName: c.carrier === 'OTHER' ? (c.carrierName ?? 'Courier') : (CARRIERS[c.carrier as CarrierKey]?.name ?? c.carrier),
  trackingNo: c.trackingNo,
  trackUrl: c.trackingNo ? carrierUrl(c.carrier, c.trackingNo) : null,
  sentOn: c.sentOn.toISOString().slice(0, 10),
  by: c.createdByRole,
  receivedAt: c.receivedAt,
});

/**
 * Papers on their way. At "originals collected" they come from the customer (the lawyer books a
 * pickup, or the customer sends them); at the dispatch steps they go to the customer. The receiver
 * says when they have arrived; for papers to the customer the lawyer may too.
 */
@Injectable()
export class CouriersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
  ) {}

  /** The ownership filter: the customer's own order, or the case this lawyer is working on. */
  private mine(who: Who): Prisma.OrderWhereInput {
    return who.role === 'LAWYER' ? caseOf(who.id) : { customerId: who.id };
  }

  async save(who: Who, orderId: string, body: CourierInput) {
    // handed over in person: it has arrived by definition, and only the lawyer records it
    const hand = body.carrier === 'HAND';
    if (hand && who.role !== 'LAWYER') throw new BadRequestException({ code: 'NO_COURIER_NOW', message: 'Add the courier details.' });
    const { fresh, direction, id } = await this.prisma.db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      const o = await tx.order.findFirst({ where: { id: orderId, ...this.mine(who) }, select: { state: true, stageKey: true } });
      if (!o) throw notFound();
      if (who.role === 'CUSTOMER') await assertConsent(tx, who.id);
      const direction: CourierDirection = o.stageKey === COLLECT_STAGE ? 'FROM_CUSTOMER' : 'TO_CUSTOMER';
      const atStep = who.role === 'LAWYER' ? ADDRESS_STAGES.includes(o.stageKey) : o.stageKey === COLLECT_STAGE;
      if (!['IN_PROGRESS', 'ON_HOLD'].includes(o.state) || !atStep) throw conflict('NO_COURIER_NOW', 'Courier details can be added at the step that collects or sends papers.');

      const open = await tx.orderCourier.findFirst({ where: { orderId, direction, receivedAt: null }, select: { id: true, trackingNo: true } });
      const data = { carrier: body.carrier, carrierName: body.carrier === 'OTHER' ? body.carrierName! : null, trackingNo: hand ? null : body.trackingNo!, sentOn: new Date(`${body.sentOn}T00:00:00Z`), createdById: who.id, createdByRole: who.role, ...(hand && { receivedAt: new Date(), receivedByRole: who.role }) };
      const row = open ? await tx.orderCourier.update({ where: { id: open.id }, data, select: { id: true } }) : await tx.orderCourier.create({ data: { orderId, direction, ...data }, select: { id: true } });
      await this.record(tx, who, orderId, hand ? (direction === 'TO_CUSTOMER' ? 'PAPERS_GIVEN' : 'PAPERS_TAKEN') : direction === 'TO_CUSTOMER' ? 'COURIER_SENT' : who.role === 'CUSTOMER' ? 'PAPERS_SENT' : 'PICKUP_BOOKED', row.id);
      return { fresh: hand || open?.trackingNo !== body.trackingNo, direction, id: row.id };
    });
    // a corrected date alone is not worth a message
    if (fresh) {
      if (who.role === 'CUSTOMER') await tellCaseLawyer(this.prisma.db, this.notifications, orderId);
      else if (hand) await (direction === 'TO_CUSTOMER' ? this.notifications.orderUpdate(orderId, 'PAPERS_GIVEN') : undefined);
      else await this.notifications.orderUpdate(orderId, direction === 'TO_CUSTOMER' ? 'COURIER_SENT' : 'PICKUP_BOOKED');
    }
    return { id, saved: true };
  }

  async received(who: Who, orderId: string, courierId: string) {
    // the customer confirms only what was sent to them, also after the case is closed
    await this.prisma.db.$transaction(async (tx) => {
      const n = await tx.orderCourier.updateMany({
        where: { id: courierId, orderId, receivedAt: null, order: this.mine(who), ...(who.role === 'CUSTOMER' && { direction: 'TO_CUSTOMER' }) },
        data: { receivedAt: new Date(), receivedByRole: who.role },
      });
      if (!n.count) {
        const there = await tx.orderCourier.findFirst({ where: { id: courierId, orderId, order: this.mine(who) }, select: { receivedAt: true } });
        if (there?.receivedAt) throw conflict('ALREADY_RECEIVED', 'This is already marked as received.');
        throw notFound('COURIER_NOT_FOUND', 'Courier not found.');
      }
      await this.record(tx, who, orderId, 'COURIER_RECEIVED', courierId);
    });
    if (who.role === 'CUSTOMER') await tellCaseLawyer(this.prisma.db, this.notifications, orderId);
    return { id: courierId, received: true };
  }

  /** Timeline (no tracking number on it) and audit. */
  private async record(tx: Tx, who: Who, orderId: string, type: string, courierId: string) {
    const actor = { actorId: who.id, actorRole: who.role };
    await tx.orderEvent.create({ data: { orderId, type, ...actor }, select: { id: true } });
    await tx.order.update({ where: { id: orderId }, data: { lastActivityAt: new Date() }, select: { id: true } });
    if (who.role === 'LAWYER') await tx.auditLog.create({ data: { ...actor, action: type, entity: 'order_courier', entityId: courierId, metadata: { orderId } }, select: { id: true } });
  }
}
