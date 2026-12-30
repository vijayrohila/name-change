import { Controller, Get } from '@nestjs/common';
import { formatCaseNo } from '@naamsaathi/shared';
import { Roles } from '../auth/decorators.js';
import { PrismaService } from '../core/prisma.service.js';
import { NEEDS_LAWYER, NEEDS_REFUND, OrdersService } from '../orders/orders.service.js';

const DAY = 86_400_000;
const IST = 5.5 * 3_600_000;
export const DASHBOARD_DAYS = 30;

/** Midnight India time of the day `t` falls in, as a UTC instant. */
export const istMidnight = (t: number) => new Date(Math.floor((t + IST) / DAY) * DAY - IST);
/** "YYYY-MM-DD" of the India-time day `t` falls in. */
const istDay = (t: number) => new Date(t + IST).toISOString().slice(0, 10);

/**
 * The admin's first screen: counts and sums only, never a customer's personal data.
 * Every number comes from an index:
 *   orders (created_at, id) · (state, last_activity_at) · group by state
 *   lawyer_tasks (order_id) · lawyer_tasks (status, submitted_at)
 *   data_requests (status, due_at) · lawyer_payouts (status, period_end)
 *   invoices (issued_at) · credit_notes (issued_at)
 */
@Roles('ADMIN')
@Controller('admin/dashboard')
export class DashboardController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
  ) {}

  @Get()
  async dashboard() {
    const db = this.prisma.db;
    const now = Date.now();
    const today = istMidnight(now);
    const from = new Date(today.getTime() - (DASHBOARD_DAYS - 1) * DAY);
    const staleBefore = new Date(now - 5 * DAY);
    const soon = new Date(now + 7 * DAY);
    const open = ['PAYMENT_PENDING', 'IN_PROGRESS', 'ON_HOLD'] as const;
    const openRequests = ['OPEN', 'IN_PROGRESS'] as const;

    const [
      newToday,
      invoicedToday,
      creditedToday,
      byState,
      withoutLawyer,
      refundsDue,
      stale,
      feesToApprove,
      privacyDueSoon,
      privacyOverdue,
      payouts,
      ordersByDay,
      invoicedByDay,
      creditedByDay,
      recent,
    ] = await Promise.all([
      db.order.count({ where: { createdAt: { gte: today } } }),
      db.invoice.aggregate({ where: { issuedAt: { gte: today } }, _sum: { totalPaise: true } }),
      db.creditNote.aggregate({ where: { issuedAt: { gte: today } }, _sum: { totalPaise: true } }),
      db.order.groupBy({ by: ['state'], _count: { _all: true } }),
      db.order.count({ where: NEEDS_LAWYER }),
      db.order.count({ where: NEEDS_REFUND }),
      db.order.count({ where: { state: { in: [...open] }, lastActivityAt: { lt: staleBefore } } }),
      db.lawyerTask.count({ where: { status: 'SUBMITTED' } }),
      db.dataRequest.count({ where: { status: { in: [...openRequests] }, dueAt: { gte: new Date(now), lt: soon } } }),
      db.dataRequest.count({ where: { status: { in: [...openRequests] }, dueAt: { lt: new Date(now) } } }),
      db.lawyerPayout.aggregate({ where: { status: 'PENDING' }, _count: { _all: true }, _sum: { amountPaise: true } }),
      db.$queryRaw<{ day: string; n: number }[]>`
        SELECT to_char(("created_at" AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS "day", count(*)::int AS "n"
        FROM "orders" WHERE "created_at" >= ${from} GROUP BY 1`,
      db.$queryRaw<{ day: string; paise: bigint }[]>`
        SELECT to_char(("issued_at" AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS "day", sum("total_paise")::bigint AS "paise"
        FROM "invoices" WHERE "issued_at" >= ${from} GROUP BY 1`,
      db.$queryRaw<{ day: string; paise: bigint }[]>`
        SELECT to_char(("issued_at" AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS "day", sum("total_paise")::bigint AS "paise"
        FROM "credit_notes" WHERE "issued_at" >= ${from} GROUP BY 1`,
      db.order.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 5,
        select: { id: true, caseNumber: true, serviceId: true, stageKey: true, state: true, totalPaise: true, createdAt: true, plan: { select: { code: true } } },
      }),
    ]);

    const names = await this.orders.listNames(recent.map((o) => ({ serviceId: o.serviceId, planCode: o.plan?.code ?? null, stageKey: o.stageKey })));
    const count = Object.fromEntries(byState.map((r) => [r.state, r._count._all])) as Record<string, number>;
    const orders = new Map(ordersByDay.map((r) => [r.day, r.n]));
    const billed = new Map<string, number>();
    for (const r of invoicedByDay) billed.set(r.day, (billed.get(r.day) ?? 0) + Number(r.paise));
    for (const r of creditedByDay) billed.set(r.day, (billed.get(r.day) ?? 0) - Number(r.paise));

    return {
      asOf: new Date(now).toISOString(),
      today: {
        newOrders: newToday,
        billedPaise: (invoicedToday._sum.totalPaise ?? 0) - (creditedToday._sum.totalPaise ?? 0),
        inProgress: count['IN_PROGRESS'] ?? 0,
        onHold: count['ON_HOLD'] ?? 0,
        paymentPending: count['PAYMENT_PENDING'] ?? 0,
      },
      attention: {
        ordersWithoutLawyer: withoutLawyer,
        refundsDue,
        noUpdate5Days: stale,
        lawyerFeesToApprove: feesToApprove,
        privacyDueIn7Days: privacyDueSoon,
        privacyOverdue,
        payoutsToPay: payouts._count._all,
        payoutsToPayPaise: payouts._sum.amountPaise ?? 0,
      },
      // one entry per India-time day, oldest first, days without orders included
      days: Array.from({ length: DASHBOARD_DAYS }, (_, i) => {
        const day = istDay(from.getTime() + i * DAY);
        return { day, orders: orders.get(day) ?? 0, billedPaise: billed.get(day) ?? 0 };
      }),
      recent: recent.map((o) => ({ id: o.id, caseNo: formatCaseNo(o.caseNumber), serviceId: o.serviceId, ...names({ serviceId: o.serviceId, planCode: o.plan?.code ?? null, stageKey: o.stageKey }), state: o.state, totalPaise: o.totalPaise, createdAt: o.createdAt })),
    };
  }
}
