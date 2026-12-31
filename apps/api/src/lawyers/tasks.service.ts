import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type Role, type TaskStatus } from '@naamsaathi/db';
import {
  ADDRESS_STAGES,
  documentsForCase,
  formatCaseNo,
  stagesForPlan,
  type ServiceConfig,
  type AssignTask,
  type LawyerTaskQuery,
  type TASK_DECLINE_REASONS,
} from '@naamsaathi/shared';
import { CatalogueService } from '../catalogue/catalogue.service.js';
import { AAD, AAD_ROW, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { consented } from '../orders/case-access.js';
import { decodeCursor, encodeCursor } from '../portals/cursor.js';
import { DASHBOARD_DAYS, istMidnight } from '../portals/dashboard.js';

const OPEN: TaskStatus[] = ['NEW', 'ACCEPTED', 'SUBMITTED'];
type Admin = { id: string };
const notFound = () => new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
const conflict = (code: string, message: string) => new ConflictException({ code, message });

/**
 * Orders given to lawyers: one lawyer handles an order from start to end (the work itself is in
 * orders/, open to them only while their task is ACCEPTED). A lawyer only ever sees their own tasks
 * (the ownership filter is in every query), never the customer's mobile, email or delivery address.
 * When the order closes the task becomes SUBMITTED and the admin approves the fee. All audited.
 */
@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly catalogue: CatalogueService,
    private readonly notifications: NotificationService,
  ) {}

  // ───────────── admin: give an order to a lawyer ─────────────

  async assign(admin: Admin, orderId: string, body: AssignTask) {
    const db = this.prisma.db;
    const dueAt = new Date(body.dueAt);
    if (dueAt.getTime() <= Date.now()) throw new BadRequestException({ code: 'DUE_IN_PAST', message: 'The due date must be in the future.' });

    const [order, lawyer] = await Promise.all([
      db.order.findUnique({ where: { id: orderId }, select: { state: true, caseNumber: true } }),
      db.lawyerProfile.findUnique({ where: { userId: body.lawyerId }, select: { payoutPerTaskPaise: true, user: { select: { status: true } } } }),
    ]);
    if (!order) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    if (order.state !== 'IN_PROGRESS' && order.state !== 'ON_HOLD') throw conflict('ORDER_NOT_ACTIVE', 'Work can be sent for paid, open orders only.');
    if (!lawyer || lawyer.user.status !== 'ACTIVE') throw new NotFoundException({ code: 'LAWYER_NOT_FOUND', message: 'This lawyer is not active.' });

    let task;
    try {
      task = await db.$transaction(async (tx) => {
        const t = await tx.lawyerTask.create({
          data: {
            orderId,
            lawyerId: body.lawyerId,
            workType: 'CASE',
            briefEnc: this.crypto.encryptString(body.note ?? '', AAD.taskBrief),
            dueAt,
            payoutPaise: body.payoutPaise ?? lawyer.payoutPerTaskPaise,
            costs: body.costs,
            assignedById: admin.id,
          },
          select: { id: true, workType: true, status: true, dueAt: true, payoutPaise: true },
        });
        // Not on the customer's timeline: who does the work is internal.
        await tx.orderEvent.create({ data: { orderId, type: 'TASK_ASSIGNED', isPublic: false, actorId: admin.id, actorRole: 'ADMIN', params: { taskId: t.id } }, select: { id: true } });
        await this.audit(tx, admin.id, 'ADMIN', 'TASK_ASSIGNED', t.id, { orderId, lawyerId: body.lawyerId, payoutPaise: t.payoutPaise, costs: body.costs });
        return t;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw conflict('TASK_ALREADY_OPEN', 'This order already has a lawyer. Take the case back first.');
      }
      throw e;
    }
    await this.notifications.accountUpdate(body.lawyerId, 'TASK_ASSIGNED', order.caseNumber);
    return task;
  }

  // ───────────── lawyer: my tasks ─────────────

  /** Open tasks by due date (soonest first), closed ones latest first. Index lawyer_tasks_open_idx / (lawyer_id, status, due_at). */
  /**
   * The lawyer's first screen: their own cases only (lawyer_id in every query, index
   * lawyer_tasks (lawyer_id, status, due_at)); case number and service, never customer details.
   */
  async overviewForLawyer(lawyerId: string) {
    const db = this.prisma.db;
    const now = Date.now();
    const from = new Date(istMidnight(now).getTime() - (DASHBOARD_DAYS - 1) * 86_400_000);
    const working: TaskStatus[] = ['NEW', 'ACCEPTED'];
    const [byStatus, overdue, dueSoon, next, earnedByDay] = await Promise.all([
      db.lawyerTask.groupBy({ by: ['status'], where: { lawyerId }, _count: { _all: true } }),
      db.lawyerTask.count({ where: { lawyerId, status: { in: working }, dueAt: { lt: new Date(now) } } }),
      db.lawyerTask.count({ where: { lawyerId, status: { in: working }, dueAt: { gte: new Date(now), lt: new Date(now + 2 * 86_400_000) } } }),
      db.lawyerTask.findMany({
        where: { lawyerId, status: { in: OPEN } },
        orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
        take: 5,
        select: { id: true, workType: true, status: true, dueAt: true, payoutPaise: true, order: { select: { caseNumber: true, service: { select: { nameEn: true } } } } },
      }),
      db.$queryRaw<{ day: string; paise: bigint }[]>`
        SELECT to_char(("approved_at" AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS "day", sum("payout_paise")::bigint AS "paise"
        FROM "lawyer_tasks"
        WHERE "lawyer_id" = ${lawyerId}::uuid AND "status" = 'APPROVED' AND "approved_at" >= ${from}
        GROUP BY 1`,
    ]);
    const count = Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])) as Partial<Record<TaskStatus, number>>;
    const earned = new Map(earnedByDay.map((r) => [r.day, Number(r.paise)]));
    return {
      asOf: new Date(now).toISOString(),
      counts: {
        toAccept: count.NEW ?? 0,
        inWork: count.ACCEPTED ?? 0,
        withTeam: count.SUBMITTED ?? 0,
        approved: count.APPROVED ?? 0,
      },
      overdue,
      dueIn2Days: dueSoon,
      next: next.map((t) => ({
        id: t.id,
        caseNo: formatCaseNo(t.order.caseNumber),
        service: t.order.service.nameEn,
        workType: t.workType,
        status: t.status,
        dueAt: t.dueAt,
        payoutPaise: t.payoutPaise,
      })),
      days: Array.from({ length: DASHBOARD_DAYS }, (_, i) => {
        const day = new Date(from.getTime() + i * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10);
        return { day, earnedPaise: earned.get(day) ?? 0 };
      }),
    };
  }

  async listForLawyer(lawyerId: string, q: LawyerTaskQuery) {
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    const open = q.scope === 'open';
    const rows = await this.prisma.db.lawyerTask.findMany({
      where: {
        lawyerId,
        status: open ? { in: OPEN } : { notIn: OPEN },
        ...(after &&
          (open
            ? { dueAt: { gte: after.createdAt }, OR: [{ dueAt: { gt: after.createdAt } }, { id: { gt: after.id } }] }
            : { dueAt: { lte: after.createdAt }, OR: [{ dueAt: { lt: after.createdAt } }, { id: { lt: after.id } }] })),
      },
      orderBy: open ? [{ dueAt: 'asc' }, { id: 'asc' }] : [{ dueAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      select: {
        id: true,
        workType: true,
        status: true,
        dueAt: true,
        payoutPaise: true,
        order: { select: { caseNumber: true, stateCode: true, service: { select: { nameEn: true, nameHi: true } } } },
      },
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((t) => ({
        id: t.id,
        caseNo: formatCaseNo(t.order.caseNumber),
        service: { en: t.order.service.nameEn, hi: t.order.service.nameHi },
        stateCode: t.order.stateCode,
        workType: t.workType,
        status: t.status,
        dueAt: t.dueAt,
        payoutPaise: t.payoutPaise,
      })),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.dueAt, last.id) : null,
    };
  }

  /** The case as offered: what it is, every step of the work, due date, fee, note. No name and no papers: the customer's details open only after accepting (GET lawyer/orders/:id). */
  async detailForLawyer(lawyerId: string, taskId: string) {
    const t = await this.prisma.db.lawyerTask.findFirst({
      where: { id: taskId, lawyerId },
      select: {
        id: true,
        orderId: true,
        workType: true,
        status: true,
        briefEnc: true,
        createdAt: true,
        dueAt: true,
        payoutPaise: true,
        costs: true,
        declineReason: true,
        submittedAt: true,
        approvedAt: true,
        order: {
          select: {
            caseNumber: true,
            stateCode: true,
            caseType: true,
            serviceId: true,
            stageKey: true,
            plan: { select: { code: true, nameEn: true } },
            service: { select: { nameEn: true, nameHi: true } },
            // how much is already in, never the files themselves
            documents: { where: { status: { not: 'SUPERSEDED' } }, select: { docTypeKey: true, status: true } },
            customer: { select: { consents: { where: consented.customer.consents.some, select: { id: true }, take: 1 } } },
          },
        },
      },
    });
    if (!t) throw notFound();
    const open = OPEN.includes(t.status);
    // a closed case keeps its outline; an open one shows nothing to work from without consent
    const consentWithdrawn = open && !t.order.customer.consents.length;
    const config = (await this.catalogue.get(t.order.serviceId, { includeInactive: true }))?.config;
    return {
      id: t.id,
      caseNo: formatCaseNo(t.order.caseNumber),
      service: { en: t.order.service.nameEn, hi: t.order.service.nameHi },
      plan: t.order.plan?.nameEn ?? null,
      stateCode: t.order.stateCode,
      caseType: config?.formSchema.caseTypes?.find((c) => c.key === t.order.caseType)?.label.en ?? t.order.caseType,
      status: t.status,
      givenAt: t.createdAt,
      /** what the work is, to decide on before accepting */
      offer: t.status === 'NEW' && config && !consentWithdrawn ? this.offer(config, t.order) : null,
      /** set while the lawyer may work on the order */
      orderId: t.status === 'ACCEPTED' && !consentWithdrawn ? t.orderId : null,
      consentWithdrawn,
      // the note only while the case is open; a declined, taken back or finished one keeps its outline
      note: open && !consentWithdrawn ? this.crypto.decryptString(t.briefEnc, AAD.taskBrief) || null : null,
      dueAt: t.dueAt,
      payoutPaise: t.payoutPaise,
      costs: t.costs,
      declineReason: t.declineReason,
      submittedAt: t.submittedAt,
      approvedAt: t.approvedAt,
    };
  }

  private offer(config: ServiceConfig, o: { stageKey: string; caseType: string | null; plan: { code: string } | null; documents: { docTypeKey: string; status: string }[] }) {
    const stages = stagesForPlan(config.stages, o.plan?.code ?? null);
    const now = stages.findIndex((s) => s.key === o.stageKey);
    return {
      steps: stages.map((s, i) => ({
        key: s.key,
        label: s.label.en,
        needs: s.needs ?? null,
        drafts: (s.drafts ?? []).map((d) => d.label.en),
        address: ADDRESS_STAGES.includes(s.key),
        status: i < now ? 'done' : i === now ? 'current' : 'upcoming',
      })),
      documents: documentsForCase(config.documents, o.caseType).map((d) => ({ label: d.label.en, optional: d.optional, status: o.documents.find((x) => x.docTypeKey === d.key)?.status ?? 'MISSING' })),
    };
  }

  accept(lawyerId: string, taskId: string) {
    return this.lawyerMove(lawyerId, taskId, ['NEW'], { status: 'ACCEPTED', acceptedAt: new Date() }, 'TASK_ACCEPTED', {}, 'LAWYER_ACCEPTED');
  }

  decline(lawyerId: string, taskId: string, reason: (typeof TASK_DECLINE_REASONS)[number]) {
    return this.lawyerMove(lawyerId, taskId, ['NEW'], { status: 'DECLINED', declineReason: reason }, 'TASK_DECLINED', { reason });
  }

  // ───────────── admin: review ─────────────

  async listForOrder(orderId: string) {
    const rows = await this.prisma.db.lawyerTask.findMany({
      where: { orderId }, // index lawyer_tasks(order_id)
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        workType: true,
        status: true,
        dueAt: true,
        payoutPaise: true,
        costs: true,
        declineReason: true,
        submittedAt: true,
        approvedAt: true,
        payoutId: true,
        lawyer: { select: { userId: true, city: true, user: { select: { nameEnc: true } } } },
      },
    });
    return rows.map(({ lawyer, ...t }) => ({ ...t, lawyer: { id: lawyer.userId, city: lawyer.city, name: this.crypto.decryptOptional(lawyer.user.nameEnc, AAD_ROW.userName(lawyer.userId)) } }));
  }

  /** The order is closed and the fee is right: it joins the lawyer's next payout. */
  async approve(admin: Admin, taskId: string) {
    return this.adminMove(admin, taskId, ['SUBMITTED'], { status: 'APPROVED', approvedAt: new Date() }, 'TASK_APPROVED', {}, null);
  }

  /** Take the case back (the order can then go to someone else), or, once the order is closed, pay no fee for it. */
  async cancel(admin: Admin, taskId: string) {
    return this.adminMove(admin, taskId, ['NEW', 'ACCEPTED', 'SUBMITTED'], { status: 'CANCELLED' }, 'TASK_CANCELLED', {}, 'TASK_CANCELLED');
  }

  // ───────────── helpers ─────────────

  /** A state change that only happens from the given statuses (conditional update: no races). */
  private async lawyerMove(lawyerId: string, taskId: string, from: TaskStatus[], data: Prisma.LawyerTaskUpdateManyMutationInput, action: string, meta: Record<string, string>, customerEvent?: string) {
    return this.prisma.db.$transaction(async (tx) => {
      const n = await tx.lawyerTask.updateMany({ where: { id: taskId, lawyerId, status: { in: from } }, data });
      if (n.count === 0) {
        const exists = await tx.lawyerTask.findFirst({ where: { id: taskId, lawyerId }, select: { id: true } });
        if (!exists) throw notFound();
        throw conflict('TASK_STATE_CHANGED', 'This task has already moved on.');
      }
      await this.audit(tx, lawyerId, 'LAWYER', action, taskId, meta);
      if (customerEvent) {
        const { orderId } = await tx.lawyerTask.findUniqueOrThrow({ where: { id: taskId }, select: { orderId: true } });
        await tx.orderEvent.create({ data: { orderId, type: customerEvent, actorId: lawyerId, actorRole: 'LAWYER' }, select: { id: true } });
        await tx.order.update({ where: { id: orderId }, data: { lastActivityAt: new Date() }, select: { id: true } });
      }
      return { id: taskId, status: data.status as TaskStatus };
    });
  }

  private async adminMove(
    admin: Admin,
    taskId: string,
    from: TaskStatus[],
    data: Prisma.LawyerTaskUpdateManyMutationInput,
    action: string,
    meta: Record<string, string>,
    tellLawyer: 'TASK_CANCELLED' | null,
  ) {
    const t = await this.prisma.db.lawyerTask.findUnique({ where: { id: taskId }, select: { lawyerId: true, orderId: true, order: { select: { caseNumber: true } } } });
    if (!t) throw notFound();
    await this.prisma.db.$transaction(async (tx) => {
      const n = await tx.lawyerTask.updateMany({ where: { id: taskId, status: { in: from } }, data });
      if (n.count === 0) throw conflict('TASK_STATE_CHANGED', 'This task cannot be changed in its current state.');
      await tx.orderEvent.create({ data: { orderId: t.orderId, type: action, isPublic: false, actorId: admin.id, actorRole: 'ADMIN', params: { taskId, ...meta } }, select: { id: true } });
      await this.audit(tx, admin.id, 'ADMIN', action, taskId, { orderId: t.orderId, ...meta });
    });
    if (tellLawyer) await this.notifications.accountUpdate(t.lawyerId, tellLawyer, t.order.caseNumber);
    return { id: taskId, status: data.status as TaskStatus };
  }

  private async audit(tx: Prisma.TransactionClient, actorId: string, role: Role, action: string, taskId: string, metadata: Record<string, string | number>) {
    await tx.auditLog.create({ data: { actorId, actorRole: role, action, entity: 'lawyer_task', entityId: taskId, metadata }, select: { id: true } });
  }
}
