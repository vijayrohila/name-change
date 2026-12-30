import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { OrderState } from '@naamsaathi/db';
import { ADDRESS_STAGES, stagesForPlan, stepMissing, type CANCEL_REASONS, type HOLD_REASONS } from '@naamsaathi/shared';
import { CatalogueService } from '../catalogue/catalogue.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { assertCaseOf, closeCase, WITH_LAWYER } from './case-access.js';
import { currentFile } from './files.service.js';
import { advanceIfReady, lockOrder, moveStage, type Tx } from './progress.js';

/** Documents are kept this long after an order is completed or cancelled (privacy notice). */
const RETENTION_MS = 90 * 24 * 60 * 60_000;

type Actor = { id: string; role: 'LAWYER' | 'ADMIN' };
const conflict = (code: string, message: string, extra: Record<string, unknown> = {}) => new ConflictException({ code, message, ...extra });

/**
 * What the case's lawyer does to an order: finish the current (manual) step, put on hold, resume,
 * cancel. The admin only cancels an order that has no lawyer, and alone refunds money. Steps that wait for payment, documents, verification or approval move by
 * themselves and cannot be skipped from here. Every action is audited and shown on the timeline.
 */
@Injectable()
export class OrderActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalogue: CatalogueService,
    private readonly notifications: NotificationService,
  ) {}

  async advance(lawyer: { id: string }, orderId: string, fromStageKey: string, confirmed = false) {
    const head = await this.head(orderId);
    const service = await this.catalogue.get(head.serviceId, { includeInactive: true });
    if (!service) throw conflict('SERVICE_CONFIG_MISSING', 'The service for this order is not configured.');

    const result = await this.prisma.db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      await assertCaseOf(tx, lawyer.id, orderId);
      const o = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { state: true, stageKey: true, paidPaise: true, totalPaise: true, deliveryAddressEnc: true, plan: { select: { code: true } } },
      });
      if (o.state !== 'IN_PROGRESS') throw conflict('ORDER_NOT_ACTIVE', 'Only an order in progress can move on.');
      if (o.stageKey !== fromStageKey) throw conflict('STAGE_CHANGED', 'The order has moved since you opened it. Please reload.', { stageKey: o.stageKey });
      const stages = stagesForPlan(service.config.stages, o.plan?.code ?? null);
      const i = stages.findIndex((s) => s.key === o.stageKey);
      const stage = stages[i];
      if (!stage) throw conflict('STAGE_UNKNOWN', 'The current step is not in the service configuration.');
      if (stage.needs) {
        throw conflict('STAGE_NOT_MANUAL', `This step finishes by itself when its ${stage.needs} is done.`, { needs: stage.needs });
      }

      // the work of this step must be there (the lawyer's page shows the same check)
      const [files, couriers, drafts] = await Promise.all([
        tx.orderFile.findMany({ where: { orderId, ...currentFile() }, select: { kind: true } }),
        tx.orderCourier.findMany({ where: { orderId }, select: { direction: true, receivedAt: true } }),
        tx.draft.count({ where: { orderId } }),
      ]);
      const missing = stepMissing(stage.key, { files, couriers, drafts, confirmed });
      if (missing) throw conflict(missing.code, missing.message);

      if (i === stages.length - 1) {
        // Last step: the case is complete, but only when fully paid.
        if (o.paidPaise < o.totalPaise) throw conflict('BALANCE_DUE', 'The balance must be paid before the case is completed.', { duePaise: o.totalPaise - o.paidPaise });
        const now = new Date();
        await tx.order.update({ where: { id: orderId }, data: { state: 'COMPLETED', completedAt: now, lastActivityAt: now, version: { increment: 1 } }, select: { id: true } });
        await this.close(tx, orderId, now);
        await this.event(tx, { id: lawyer.id, role: 'LAWYER' }, orderId, 'ORDER_COMPLETED', { fromStage: o.stageKey });
        await this.audit(tx, { id: lawyer.id, role: 'LAWYER' }, 'ORDER_COMPLETED', orderId, { stageKey: o.stageKey });
        return { state: 'COMPLETED' as OrderState, stageKey: o.stageKey, update: 'COMPLETED' as const };
      }

      await moveStage(tx, orderId, stage.key, stages[i + 1]!.key, i + 1, { id: lawyer.id, role: 'LAWYER' });
      const moved = (await advanceIfReady(tx, service, orderId)) ?? stages[i + 1]!.key;
      await this.audit(tx, { id: lawyer.id, role: 'LAWYER' }, 'ORDER_STAGE_ADVANCED', orderId, { from: stage.key, to: moved });
      return { state: 'IN_PROGRESS' as OrderState, stageKey: moved, update: ADDRESS_STAGES.includes(moved) && !o.deliveryAddressEnc ? ('ADDRESS_NEEDED' as const) : ('STAGE_CHANGED' as const) };
    });
    await this.notifications.orderUpdate(orderId, result.update);
    return { state: result.state, stageKey: result.stageKey };
  }

  async hold(lawyer: { id: string }, orderId: string, reason: (typeof HOLD_REASONS)[number]) {
    await this.head(orderId);
    await this.prisma.db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      await assertCaseOf(tx, lawyer.id, orderId);
      const o = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { state: true } });
      if (o.state !== 'IN_PROGRESS') throw conflict('ORDER_NOT_ACTIVE', 'Only an order in progress can be put on hold.');
      await tx.order.update({ where: { id: orderId }, data: { state: 'ON_HOLD', lastActivityAt: new Date(), version: { increment: 1 } }, select: { id: true } });
      await this.event(tx, { id: lawyer.id, role: 'LAWYER' }, orderId, 'ORDER_ON_HOLD', { reason });
      await this.audit(tx, { id: lawyer.id, role: 'LAWYER' }, 'ORDER_ON_HOLD', orderId, { reason });
    });
    await this.notifications.orderUpdate(orderId, 'ON_HOLD');
    return { state: 'ON_HOLD' };
  }

  async resume(lawyer: { id: string }, orderId: string) {
    const head = await this.head(orderId);
    const service = await this.catalogue.get(head.serviceId, { includeInactive: true });
    const stageKey = await this.prisma.db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      await assertCaseOf(tx, lawyer.id, orderId);
      const o = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { state: true, stageKey: true } });
      if (o.state !== 'ON_HOLD') throw conflict('ORDER_NOT_ON_HOLD', 'This order is not on hold.');
      await tx.order.update({ where: { id: orderId }, data: { state: 'IN_PROGRESS', lastActivityAt: new Date(), version: { increment: 1 } }, select: { id: true } });
      await this.event(tx, { id: lawyer.id, role: 'LAWYER' }, orderId, 'ORDER_RESUMED', {});
      await this.audit(tx, { id: lawyer.id, role: 'LAWYER' }, 'ORDER_RESUMED', orderId, {});
      // anything finished while on hold (e.g. documents) counts now
      return (service && (await advanceIfReady(tx, service, orderId))) ?? o.stageKey;
    });
    await this.notifications.orderUpdate(orderId, 'RESUMED');
    return { state: 'IN_PROGRESS', stageKey };
  }

  /** By the case's lawyer, or by the admin while no lawyer has it. Money already paid is not refunded by this: that is the admin's (Payments). */
  async cancel(actor: Actor, orderId: string, reason: (typeof CANCEL_REASONS)[number]) {
    await this.head(orderId);
    const refundablePaise = await this.prisma.db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      if (actor.role === 'LAWYER') await assertCaseOf(tx, actor.id, orderId);
      else if (await tx.lawyerTask.count({ where: { orderId, status: { in: [...WITH_LAWYER] } } })) {
        throw conflict('CASE_WITH_LAWYER', 'A lawyer is handling this order. Take the case back first, or ask them to cancel it.');
      }
      const o = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { state: true, paidPaise: true } });
      if (!['PAYMENT_PENDING', 'IN_PROGRESS', 'ON_HOLD'].includes(o.state)) throw conflict('ORDER_CLOSED', 'This order is already closed.');
      const now = new Date();
      await tx.order.update({ where: { id: orderId }, data: { state: 'CANCELLED', cancelledAt: now, lastActivityAt: now, version: { increment: 1 } }, select: { id: true } });
      await this.close(tx, orderId, now);
      await this.event(tx, actor, orderId, 'ORDER_CANCELLED', { reason });
      await this.audit(tx, actor, 'ORDER_CANCELLED', orderId, { reason, paidPaise: o.paidPaise });
      return o.paidPaise;
    });
    await this.notifications.orderUpdate(orderId, 'CANCELLED');
    return { state: 'CANCELLED', refundablePaise };
  }

  /** Customer cancel: only an order nothing has been paid for. */
  async cancelByCustomer(customerId: string, orderId: string) {
    const found = await this.prisma.db.order.findFirst({ where: { id: orderId, customerId }, select: { id: true } });
    if (!found) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    await this.prisma.db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      const o = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { state: true, paidPaise: true } });
      if (o.state !== 'PAYMENT_PENDING' || o.paidPaise > 0) {
        throw conflict('CANNOT_CANCEL', 'A paid order can only be cancelled by our team. Please contact us.');
      }
      const now = new Date();
      await tx.order.update({ where: { id: orderId }, data: { state: 'CANCELLED', cancelledAt: now, lastActivityAt: now, version: { increment: 1 } }, select: { id: true } });
      await this.close(tx, orderId, now);
      await tx.orderEvent.create({ data: { orderId, type: 'ORDER_CANCELLED', actorId: customerId, actorRole: 'CUSTOMER', params: { reason: 'CUSTOMER_REQUEST' } }, select: { id: true } });
    });
    return { state: 'CANCELLED' };
  }

  // ───────────── helpers ─────────────

  private async head(orderId: string) {
    const o = await this.prisma.db.order.findUnique({ where: { id: orderId }, select: { serviceId: true } });
    if (!o) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    return o;
  }

  /** Ends the lawyer's part and starts the 90-day clock for deleting the order's documents. */
  private async close(tx: Tx, orderId: string, now: Date) {
    await closeCase(tx, orderId, now);
    const deleteAfter = new Date(now.getTime() + RETENTION_MS);
    await tx.document.updateMany({ where: { orderId, deleteAfter: null }, data: { deleteAfter } });
    await tx.orderFile.updateMany({ where: { orderId, deleteAfter: null }, data: { deleteAfter } });
  }

  private async event(tx: Tx, actor: Actor, orderId: string, type: string, params: Record<string, string>) {
    await tx.orderEvent.create({ data: { orderId, type, actorId: actor.id, actorRole: actor.role, params }, select: { id: true } });
  }

  private async audit(tx: Tx, actor: Actor, action: string, orderId: string, metadata: Record<string, string | number>) {
    await tx.auditLog.create({ data: { actorId: actor.id, actorRole: actor.role, action, entity: 'order', entityId: orderId, metadata }, select: { id: true } });
  }
}
