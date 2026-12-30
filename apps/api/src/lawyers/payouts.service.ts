import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@naamsaathi/db';
import type { CreatePayout, PayoutListQuery } from '@naamsaathi/shared';
import { AAD, AAD_ROW, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { afterCursor, decodeCursor, encodeCursor } from '../portals/cursor.js';

const DAY_MS = 86_400_000;
/** Payout periods are Indian calendar days. */
const istStart = (day: string) => new Date(`${day}T00:00:00+05:30`);
const dateOnly = (day: string) => new Date(`${day}T00:00:00Z`);

/**
 * Lawyer payouts (sample schedule: 1st and 15th). A payout collects the lawyer's APPROVED tasks
 * of the period that are not in a payout yet; each task can be paid exactly once.
 */
@Injectable()
export class PayoutsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly notifications: NotificationService,
  ) {}

  async create(admin: { id: string }, body: CreatePayout) {
    const from = istStart(body.periodStart);
    const to = new Date(istStart(body.periodEnd).getTime() + DAY_MS);
    try {
      return await this.prisma.db.$transaction(async (tx) => {
        // partial index lawyer_tasks_unpaid_idx (lawyer_id, approved_at) WHERE APPROVED AND payout_id IS NULL
        const tasks = await tx.lawyerTask.findMany({
          where: { lawyerId: body.lawyerId, status: 'APPROVED', payoutId: null, approvedAt: { gte: from, lt: to } },
          select: { id: true, payoutPaise: true },
        });
        if (!tasks.length) throw new ConflictException({ code: 'NOTHING_TO_PAY', message: 'No approved, unpaid work in this period.' });
        const amountPaise = tasks.reduce((sum, t) => sum + t.payoutPaise, 0);
        const payout = await tx.lawyerPayout.create({
          data: { lawyerId: body.lawyerId, periodStart: dateOnly(body.periodStart), periodEnd: dateOnly(body.periodEnd), amountPaise },
          select: { id: true, amountPaise: true, status: true },
        });
        // Only tasks still unpaid are taken; if another payout took one meanwhile, nothing is saved.
        const n = await tx.lawyerTask.updateMany({ where: { id: { in: tasks.map((t) => t.id) }, payoutId: null }, data: { payoutId: payout.id } });
        if (n.count !== tasks.length) throw new ConflictException({ code: 'PAYOUT_CHANGED', message: 'Another payout took some of these tasks. Please try again.' });
        await tx.auditLog.create({
          data: { actorId: admin.id, actorRole: 'ADMIN', action: 'PAYOUT_CREATED', entity: 'lawyer_payout', entityId: payout.id, metadata: { lawyerId: body.lawyerId, tasks: tasks.length, amountPaise } },
          select: { id: true },
        });
        return { ...payout, tasks: tasks.length };
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException({ code: 'PAYOUT_EXISTS', message: 'This lawyer already has a payout starting on that day.' });
      }
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') {
        throw new NotFoundException({ code: 'LAWYER_NOT_FOUND', message: 'Lawyer not found.' });
      }
      throw e;
    }
  }

  async markPaid(admin: { id: string }, payoutId: string, referenceNo: string) {
    const db = this.prisma.db;
    const n = await db.lawyerPayout.updateMany({ where: { id: payoutId, status: 'PENDING' }, data: { status: 'PAID', paidAt: new Date(), referenceNo } });
    const p = await db.lawyerPayout.findUnique({ where: { id: payoutId }, select: { lawyerId: true, status: true } });
    if (!p) throw new NotFoundException({ code: 'PAYOUT_NOT_FOUND', message: 'Payout not found.' });
    if (n.count === 0) throw new ConflictException({ code: 'ALREADY_PAID', message: 'This payout is already marked as paid.' });
    await db.auditLog.create({ data: { actorId: admin.id, actorRole: 'ADMIN', action: 'PAYOUT_PAID', entity: 'lawyer_payout', entityId: payoutId, metadata: { referenceNo } }, select: { id: true } });
    await this.notifications.accountUpdate(p.lawyerId, 'PAYOUT_PAID');
    return { id: payoutId, status: 'PAID' };
  }

  /** Admin: all payouts; lawyer: their own (lawyerId set). Newest first, keyset (created_at, id). */
  async list(q: PayoutListQuery, lawyerId?: string) {
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    const rows = await this.prisma.db.lawyerPayout.findMany({
      where: { ...(lawyerId && { lawyerId }), ...(q.status && { status: q.status }), ...(after && afterCursor(after, 'desc')) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      select: {
        id: true,
        periodStart: true,
        periodEnd: true,
        amountPaise: true,
        status: true,
        referenceNo: true,
        paidAt: true,
        createdAt: true,
        _count: { select: { tasks: true } },
        lawyer: { select: { userId: true, user: { select: { nameEnc: true } } } },
      },
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((p) => ({
        id: p.id,
        periodStart: p.periodStart.toISOString().slice(0, 10),
        periodEnd: p.periodEnd.toISOString().slice(0, 10),
        amountPaise: p.amountPaise,
        status: p.status,
        referenceNo: p.referenceNo,
        paidAt: p.paidAt,
        tasks: p._count.tasks,
        ...(!lawyerId && { lawyer: { id: p.lawyer.userId, name: this.crypto.decryptOptional(p.lawyer.user.nameEnc, AAD_ROW.userName(p.lawyer.userId)) } }),
      })),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  /** Lawyer: what is approved but not yet in a payout, waiting to be transferred, and paid so far. */
  async earnings(lawyerId: string) {
    const db = this.prisma.db;
    const [unpaid, pending, paid] = await Promise.all([
      db.lawyerTask.aggregate({ where: { lawyerId, status: 'APPROVED', payoutId: null }, _sum: { payoutPaise: true }, _count: true }),
      db.lawyerPayout.aggregate({ where: { lawyerId, status: 'PENDING' }, _sum: { amountPaise: true } }),
      db.lawyerPayout.aggregate({ where: { lawyerId, status: 'PAID' }, _sum: { amountPaise: true } }),
    ]);
    return {
      approvedNotInPayoutPaise: unpaid._sum.payoutPaise ?? 0,
      approvedNotInPayoutTasks: unpaid._count,
      payoutPendingPaise: pending._sum.amountPaise ?? 0,
      paidPaise: paid._sum.amountPaise ?? 0,
    };
  }
}
