import { BadRequestException, Injectable, Logger, OnApplicationBootstrap, ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '@naamsaathi/db';
import { PrismaService } from '../core/prisma.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { QueueService, RECONCILE_QUEUE } from '../messaging/queue.service.js';
import { PaymentsService } from './payments.service.js';
import { compareDay, compareFetched, istDay, istYesterday, type Issue, type OurPayment, type TheirPayment } from './reconciliation.js';
import { RazorpayError } from './razorpay.client.js';

const PAGE = 100;
const MAX_PAGES = 50; // 5,000 payments a day is far above what we expect
const MAX_SINGLE_CHECKS = 200;
const OUR_COLUMNS = { id: true, orderId: true, razorpayOrderId: true, razorpayPaymentId: true, status: true, amountPaise: true, refundedPaise: true } as const;

/**
 * Every morning at 04:00 India time, yesterday's payments are compared with Razorpay's
 * (src/payments/reconciliation.ts has the rules). A payment captured at Razorpay but missing here
 * is recorded through the normal capture path; anything else is saved for the admin panel and the
 * admins get an email. The admin can also run it for any past day.
 */
@Injectable()
export class ReconciliationService implements OnApplicationBootstrap {
  private readonly log = new Logger('Reconciliation');

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly notifications: NotificationService,
    private readonly queue: QueueService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.queue.enabled || !this.payments.razorpay) return;
    await this.queue.instance.schedule(RECONCILE_QUEUE, '0 4 * * *', null, { tz: 'Asia/Kolkata' });
    await this.queue.instance.work(RECONCILE_QUEUE, { batchSize: 1, pollingIntervalSeconds: 60 }, async () => {
      await this.run(istYesterday(), 'SCHEDULE');
    });
  }

  /** Admin: run now for a day that has started (India time). */
  async runForAdmin(admin: { id: string }, day: string) {
    const { start } = istDay(day);
    if (start.getTime() > Date.now()) throw new BadRequestException({ code: 'DAY_IN_FUTURE', message: 'That day has not started yet.' });
    if (!this.payments.razorpay) throw new ServiceUnavailableException({ code: 'PAYMENTS_UNAVAILABLE', message: 'Razorpay is not set up.' });
    await this.prisma.db.auditLog.create({ data: { actorId: admin.id, actorRole: 'ADMIN', action: 'RECONCILIATION_RUN', entity: 'reconciliation', entityId: day }, select: { id: true } });
    return this.run(day, 'ADMIN');
  }

  /** Latest runs first (unique index on day). */
  list(limit: number) {
    return this.prisma.db.reconciliationRun.findMany({
      orderBy: { day: 'desc' },
      take: limit,
      select: { day: true, status: true, trigger: true, checked: true, repaired: true, issues: true, error: true, startedAt: true, finishedAt: true },
    });
  }

  async run(day: string, trigger: 'SCHEDULE' | 'ADMIN') {
    const db = this.prisma.db;
    const rzp = this.payments.razorpay;
    if (!rzp) throw new ServiceUnavailableException({ code: 'PAYMENTS_UNAVAILABLE', message: 'Razorpay is not set up.' });
    const { start, end } = istDay(day);
    const dayDate = new Date(`${day}T00:00:00Z`);
    await db.reconciliationRun.upsert({
      where: { day: dayDate },
      create: { day: dayDate, status: 'RUNNING', trigger },
      update: { status: 'RUNNING', trigger, checked: 0, repaired: 0, issues: [], error: null, startedAt: new Date(), finishedAt: null },
      select: { id: true },
    });

    try {
      // 1. Razorpay's list for the day
      const theirs: TheirPayment[] = [];
      for (let page = 0; page < MAX_PAGES; page++) {
        const items = await rzp.listPayments(start.getTime() / 1000, end.getTime() / 1000 - 1, page * PAGE, PAGE);
        theirs.push(...items);
        if (items.length < PAGE) break;
      }

      // 2. our rows for those payments, and the ones we hold as paid around the day (reverse check)
      const orderIds = [...new Set(theirs.map((t) => t.order_id).filter((x): x is string => !!x))];
      const paymentIds = theirs.map((t) => t.id);
      const [matched, paidHere] = await Promise.all([
        theirs.length
          ? db.payment.findMany({ where: { OR: [{ razorpayOrderId: { in: orderIds } }, { razorpayPaymentId: { in: paymentIds } }] }, select: OUR_COLUMNS })
          : Promise.resolve([]),
        // index payments(status, created_at); a checkout opened late the day before can be paid today
        db.payment.findMany({
          where: { status: { in: ['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'] }, createdAt: { gte: new Date(start.getTime() - 86_400_000), lt: end }, razorpayPaymentId: { not: null } },
          select: OUR_COLUMNS,
        }),
      ]);
      const ours = new Map<string, OurPayment>([...matched, ...paidHere].map((o) => [o.id, o as OurPayment]));
      const cmp = compareDay(theirs, [...ours.values()]);
      const issues: Issue[] = [...cmp.issues];

      // 3. repair missed captures through the normal, idempotent path
      let repaired = 0;
      for (const t of cmp.repairs) {
        const result = await this.payments.applyCapture({ razorpayOrderId: t.order_id!, razorpayPaymentId: t.id, amountPaise: t.amount, method: t.method, signatureVerified: false });
        const ok = result === 'captured' || result === 'already';
        if (result === 'captured') repaired++;
        const o = [...ours.values()].find((x) => x.razorpayOrderId === t.order_id);
        issues.push({ kind: 'MISSED_CAPTURE', razorpayPaymentId: t.id, razorpayOrderId: t.order_id, paymentId: o?.id, orderId: o?.orderId, theirAmountPaise: t.amount, resolved: ok });
      }

      // 4. paid here, not in Razorpay's list for the day: ask for each one
      for (const o of cmp.verify.slice(0, MAX_SINGLE_CHECKS)) {
        try {
          issues.push(...compareFetched(await rzp.fetchPayment(o.razorpayPaymentId!), o));
        } catch (e) {
          if (e instanceof RazorpayError && e.status === 400) issues.push({ kind: 'NOT_PAID_THERE', razorpayPaymentId: o.razorpayPaymentId!, razorpayOrderId: o.razorpayOrderId, paymentId: o.id, orderId: o.orderId, amountPaise: o.amountPaise });
          else throw e;
        }
      }

      // 5. refunds: Razorpay's refunds of the day we do not know (made in its dashboard), and ours
      //    still waiting for an answer after 2 days (the refund may never have reached Razorpay)
      const theirRefunds: { id: string; payment_id: string; amount: number }[] = [];
      for (let page = 0; page < MAX_PAGES; page++) {
        const items = await rzp.listRefunds(start.getTime() / 1000, end.getTime() / 1000 - 1, page * PAGE, PAGE);
        theirRefunds.push(...items);
        if (items.length < PAGE) break;
      }
      if (theirRefunds.length) {
        const known = new Set((await db.refund.findMany({ where: { razorpayRefundId: { in: theirRefunds.map((r) => r.id) } }, select: { razorpayRefundId: true } })).map((r) => r.razorpayRefundId));
        const payRows = await db.payment.findMany({ where: { razorpayPaymentId: { in: theirRefunds.map((r) => r.payment_id) } }, select: { id: true, orderId: true, razorpayPaymentId: true, razorpayOrderId: true } });
        const byPay = new Map(payRows.map((p) => [p.razorpayPaymentId, p]));
        for (const r of theirRefunds.filter((x) => !known.has(x.id))) {
          const p = byPay.get(r.payment_id);
          issues.push({ kind: 'REFUND_UNKNOWN', razorpayPaymentId: r.payment_id, razorpayOrderId: p?.razorpayOrderId ?? null, paymentId: p?.id, orderId: p?.orderId, theirAmountPaise: r.amount });
        }
      }
      const stuck = await db.refund.findMany({
        where: { status: 'PENDING', createdAt: { lt: new Date(Date.now() - 2 * 86_400_000) } },
        take: 100,
        select: { amountPaise: true, payment: { select: { id: true, orderId: true, razorpayPaymentId: true, razorpayOrderId: true } } },
      });
      for (const r of stuck) {
        issues.push({ kind: 'REFUND_STUCK', razorpayPaymentId: r.payment.razorpayPaymentId ?? '', razorpayOrderId: r.payment.razorpayOrderId, paymentId: r.payment.id, orderId: r.payment.orderId, amountPaise: r.amountPaise });
      }

      const open = issues.filter((i) => !(i.kind === 'MISSED_CAPTURE' && i.resolved));
      const status = open.length ? 'ISSUES' : 'OK';
      const saved = await db.reconciliationRun.update({
        where: { day: dayDate },
        data: { status, checked: theirs.length, repaired, issues: issues as unknown as Prisma.InputJsonValue, finishedAt: new Date() },
        select: { day: true, status: true, trigger: true, checked: true, repaired: true, issues: true, error: true, startedAt: true, finishedAt: true },
      });
      if (open.length) {
        this.log.warn(`${day}: ${open.length} payment issue(s) to review`);
        await this.tellAdmins();
      }
      return saved;
    } catch (e) {
      const reason = e instanceof RazorpayError ? e.message : e instanceof Error ? e.name : 'error';
      await db.reconciliationRun.update({ where: { day: dayDate }, data: { status: 'FAILED', error: reason.slice(0, 200), finishedAt: new Date() }, select: { id: true } });
      this.log.error(`${day}: check failed (${reason})`);
      throw e;
    }
  }

  private async tellAdmins(): Promise<void> {
    const admins = await this.prisma.db.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } });
    for (const a of admins) await this.notifications.accountUpdate(a.id, 'RECONCILIATION_ISSUES');
  }
}
