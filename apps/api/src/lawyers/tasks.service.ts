import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type LawyerWorkType, type Role, type TaskStatus } from '@naamsaathi/db';
import {
  formatCaseNo,
  type AssignTask,
  type DocumentMimeType,
  type LawyerTaskQuery,
  type TASK_DECLINE_REASONS,
  type TASK_RETURN_REASONS,
  type UploadIntent,
} from '@naamsaathi/shared';
import { AAD, AAD_ROW, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { decodeCursor, encodeCursor } from '../portals/cursor.js';
import { DASHBOARD_DAYS, istMidnight } from '../portals/dashboard.js';
import { EXTENSION } from '../storage/file-type.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { draftFileName, renderDraftPdf } from '../orders/draft-pdf.js';
import { UploadFlow } from '../storage/upload-flow.js';

const OPEN: TaskStatus[] = ['NEW', 'ACCEPTED', 'SUBMITTED', 'REJECTED'];
const DOWNLOAD_SECONDS = 300;
/** Which approved drafts a lawyer needs to see for each kind of work. */
export const DRAFTS_FOR: Record<LawyerWorkType, string[] | null> = {
  DRAFT: null, // the lawyer writes the draft from the brief
  NOTARY: ['affidavit', 'agreement', 'gazette_application'],
  STAMP: ['affidavit', 'agreement'],
  NEWS: ['newspaper_ad'],
};

type Admin = { id: string };
const notFound = () => new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
const conflict = (code: string, message: string) => new ConflictException({ code, message });

/**
 * Work sent to lawyers. A lawyer only ever sees their own tasks (the ownership filter is in every
 * query) and only the minimum case details: never the customer's mobile, email or address, and
 * never the customer's documents. Every lawyer and admin action is audited.
 */
@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly storage: ObjectStorage,
    private readonly uploads: UploadFlow,
    private readonly notifications: NotificationService,
  ) {}

  // ───────────── admin: send a case ─────────────

  async assign(admin: Admin, orderId: string, body: AssignTask) {
    const db = this.prisma.db;
    const dueAt = new Date(body.dueAt);
    if (dueAt.getTime() <= Date.now()) throw new BadRequestException({ code: 'DUE_IN_PAST', message: 'The due date must be in the future.' });

    const [order, lawyer] = await Promise.all([
      db.order.findUnique({ where: { id: orderId }, select: { state: true, caseNumber: true } }),
      db.lawyerProfile.findUnique({ where: { userId: body.lawyerId }, select: { workTypes: true, payoutPerTaskPaise: true, user: { select: { status: true } } } }),
    ]);
    if (!order) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    if (order.state !== 'IN_PROGRESS' && order.state !== 'ON_HOLD') throw conflict('ORDER_NOT_ACTIVE', 'Work can be sent for paid, open orders only.');
    if (!lawyer || lawyer.user.status !== 'ACTIVE') throw new NotFoundException({ code: 'LAWYER_NOT_FOUND', message: 'This lawyer is not active.' });
    if (!lawyer.workTypes.includes(body.workType)) throw new BadRequestException({ code: 'WORK_TYPE_NOT_OFFERED', message: 'This lawyer does not do this kind of work.' });

    let task;
    try {
      task = await db.$transaction(async (tx) => {
        const t = await tx.lawyerTask.create({
          data: {
            orderId,
            lawyerId: body.lawyerId,
            workType: body.workType,
            briefEnc: this.crypto.encryptString(body.brief, AAD.taskBrief),
            dueAt,
            payoutPaise: body.payoutPaise ?? lawyer.payoutPerTaskPaise,
            assignedById: admin.id,
          },
          select: { id: true, workType: true, status: true, dueAt: true, payoutPaise: true },
        });
        // Not on the customer's timeline: who does the work is internal.
        await tx.orderEvent.create({ data: { orderId, type: 'TASK_ASSIGNED', isPublic: false, actorId: admin.id, actorRole: 'ADMIN', params: { taskId: t.id, workType: t.workType } }, select: { id: true } });
        await this.audit(tx, admin.id, 'ADMIN', 'TASK_ASSIGNED', t.id, { orderId, lawyerId: body.lawyerId, workType: t.workType });
        return t;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw conflict('TASK_ALREADY_OPEN', 'This order already has an open task of this kind.');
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
    const working: TaskStatus[] = ['NEW', 'ACCEPTED', 'REJECTED'];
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
        returned: count.REJECTED ?? 0,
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

  /** The brief, and the approved draft texts this kind of work needs. No contact details, no customer documents. */
  async detailForLawyer(lawyerId: string, taskId: string) {
    const t = await this.prisma.db.lawyerTask.findFirst({
      where: { id: taskId, lawyerId },
      select: {
        id: true,
        workType: true,
        status: true,
        briefEnc: true,
        dueAt: true,
        payoutPaise: true,
        declineReason: true,
        returnReason: true,
        resultS3Key: true,
        resultMimeType: true,
        submittedAt: true,
        approvedAt: true,
        order: {
          select: {
            caseNumber: true,
            stateCode: true,
            caseType: true,
            service: { select: { nameEn: true, nameHi: true } },
            drafts: { where: { status: 'APPROVED' }, select: { id: true, kind: true, version: true, bodyEnc: true } },
          },
        },
      },
    });
    if (!t) throw notFound();
    const kinds = DRAFTS_FOR[t.workType];
    const open = OPEN.includes(t.status);
    return {
      id: t.id,
      caseNo: formatCaseNo(t.order.caseNumber),
      service: { en: t.order.service.nameEn, hi: t.order.service.nameHi },
      stateCode: t.order.stateCode,
      caseType: t.order.caseType,
      workType: t.workType,
      status: t.status,
      // the brief and texts only while the work is open; a declined, cancelled or finished task keeps its outline
      brief: open ? this.crypto.decryptString(t.briefEnc, AAD.taskBrief) : null,
      dueAt: t.dueAt,
      payoutPaise: t.payoutPaise,
      declineReason: t.declineReason,
      returnReason: t.returnReason,
      result: t.resultS3Key ? { mimeType: t.resultMimeType, submittedAt: t.submittedAt } : null,
      approvedAt: t.approvedAt,
      drafts: kinds && open
        ? t.order.drafts
            .filter((d) => kinds.includes(d.kind))
            .map((d) => ({ id: d.id, kind: d.kind, version: d.version, body: d.bodyEnc ? this.crypto.decryptString(d.bodyEnc, AAD.draftBody) : null }))
        : [],
    };
  }

  /**
   * An approved draft of the task's case as a print-ready PDF (a notary prints the affidavit on
   * stamp paper). Only the lawyer's own open task, only the kinds that work needs; audited.
   */
  async draftPdf(lawyerId: string, taskId: string, draftId: string, topSpaceMm?: number): Promise<{ fileName: string; pdf: Buffer }> {
    const db = this.prisma.db;
    const t = await db.lawyerTask.findFirst({ where: { id: taskId, lawyerId, status: { in: OPEN } }, select: { orderId: true, workType: true, order: { select: { caseNumber: true } } } });
    const kinds = t ? DRAFTS_FOR[t.workType] : null;
    const d = t && kinds ? await db.draft.findFirst({ where: { id: draftId, orderId: t.orderId, status: 'APPROVED', kind: { in: kinds } }, select: { kind: true, version: true, bodyEnc: true } }) : null;
    if (!t || !d?.bodyEnc) throw new NotFoundException({ code: 'DRAFT_NOT_FOUND', message: 'Draft not found.' });
    await db.auditLog.create({ data: { actorId: lawyerId, actorRole: 'LAWYER', action: 'DRAFT_PDF_VIEWED', entity: 'draft', entityId: draftId, metadata: { taskId } }, select: { id: true } });
    const caseNo = formatCaseNo(t.order.caseNumber);
    const pdf = await renderDraftPdf({ body: this.crypto.decryptString(d.bodyEnc, AAD.draftBody), title: `${d.kind} (${caseNo}), version ${d.version}`, approved: true, topSpaceMm });
    return { fileName: draftFileName(caseNo, d.kind, d.version), pdf };
  }

  accept(lawyerId: string, taskId: string) {
    return this.lawyerMove(lawyerId, taskId, ['NEW'], { status: 'ACCEPTED', acceptedAt: new Date() }, 'TASK_ACCEPTED', {});
  }

  decline(lawyerId: string, taskId: string, reason: (typeof TASK_DECLINE_REASONS)[number]) {
    return this.lawyerMove(lawyerId, taskId, ['NEW'], { status: 'DECLINED', declineReason: reason }, 'TASK_DECLINED', { reason });
  }

  async createResultUpload(lawyerId: string, taskId: string, body: Pick<UploadIntent, 'fileName' | 'mimeType' | 'sizeBytes'>) {
    const t = await this.prisma.db.lawyerTask.findFirst({ where: { id: taskId, lawyerId }, select: { status: true } });
    if (!t) throw notFound();
    if (t.status !== 'ACCEPTED' && t.status !== 'REJECTED') throw conflict('TASK_NOT_WORKABLE', 'Accept the task first (or wait: it is already submitted).');
    return this.uploads.begin({ scope: 'task', refId: taskId, userId: lawyerId, key: 'result', mimeType: body.mimeType, fileName: body.fileName });
  }

  async submitResult(lawyerId: string, taskId: string, uploadToken: string) {
    const token = this.uploads.open(uploadToken, { scope: 'task', refId: taskId, userId: lawyerId });
    const before = await this.prisma.db.lawyerTask.findFirst({ where: { id: taskId, lawyerId }, select: { status: true, resultS3Key: true, orderId: true } });
    if (!before) throw notFound();
    if (before.status !== 'ACCEPTED' && before.status !== 'REJECTED') throw conflict('TASK_NOT_WORKABLE', 'This task cannot take a file now.');
    const file = await this.uploads.receive(token);

    const saved = await this.prisma.db.$transaction(async (tx) => {
      // The status condition makes this safe against a double submit.
      const n = await tx.lawyerTask.updateMany({
        where: { id: taskId, lawyerId, status: { in: ['ACCEPTED', 'REJECTED'] } },
        data: { status: 'SUBMITTED', submittedAt: new Date(), resultS3Key: file.key, resultMimeType: file.mimeType, resultSha256: file.sha256, resultSizeBytes: file.sizeBytes, returnReason: null },
      });
      if (n.count === 0) return false;
      await this.audit(tx, lawyerId, 'LAWYER', 'TASK_SUBMITTED', taskId, { orderId: before.orderId, sizeBytes: file.sizeBytes });
      return true;
    });
    if (!saved) {
      await this.uploads.discard(file.key);
      throw conflict('TASK_NOT_WORKABLE', 'This task cannot take a file now.');
    }
    // A returned task's earlier file is no longer needed.
    if (before.resultS3Key) await this.uploads.discard(before.resultS3Key);
    return { id: taskId, status: 'SUBMITTED' };
  }

  // ───────────── download (the lawyer: own task; admin: any, audited) ─────────────

  async resultDownload(viewer: { id: string; role: Role }, taskId: string) {
    const db = this.prisma.db;
    const t = await db.lawyerTask.findFirst({
      where: { id: taskId, ...(viewer.role === 'LAWYER' && { lawyerId: viewer.id }) },
      select: { resultS3Key: true, resultMimeType: true, workType: true, order: { select: { caseNumber: true } } },
    });
    if (!t) throw notFound();
    if (!t.resultS3Key || !t.resultMimeType) throw conflict('NO_RESULT', 'No file has been submitted yet.');
    if (viewer.role === 'ADMIN') await db.auditLog.create({ data: { actorId: viewer.id, actorRole: 'ADMIN', action: 'TASK_RESULT_VIEWED', entity: 'lawyer_task', entityId: taskId }, select: { id: true } });
    const ext = EXTENSION[t.resultMimeType as DocumentMimeType] ?? 'bin';
    const url = await this.storage.presignDownload({
      key: t.resultS3Key,
      fileName: `${formatCaseNo(t.order.caseNumber)}-${t.workType.toLowerCase()}.${ext}`,
      contentType: t.resultMimeType,
      expiresSeconds: DOWNLOAD_SECONDS,
    });
    return { url, expiresAt: new Date(Date.now() + DOWNLOAD_SECONDS * 1000) };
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
        declineReason: true,
        returnReason: true,
        submittedAt: true,
        approvedAt: true,
        payoutId: true,
        lawyer: { select: { userId: true, city: true, user: { select: { nameEnc: true } } } },
      },
    });
    return rows.map(({ lawyer, ...t }) => ({ ...t, lawyer: { id: lawyer.userId, city: lawyer.city, name: this.crypto.decryptOptional(lawyer.user.nameEnc, AAD_ROW.userName(lawyer.userId)) } }));
  }

  async approve(admin: Admin, taskId: string) {
    return this.adminMove(admin, taskId, ['SUBMITTED'], { status: 'APPROVED', approvedAt: new Date() }, 'TASK_APPROVED', {}, null);
  }

  async returnToLawyer(admin: Admin, taskId: string, reason: (typeof TASK_RETURN_REASONS)[number]) {
    return this.adminMove(admin, taskId, ['SUBMITTED'], { status: 'REJECTED', returnReason: reason }, 'TASK_RETURNED', { reason }, 'TASK_RETURNED');
  }

  async cancel(admin: Admin, taskId: string) {
    return this.adminMove(admin, taskId, ['NEW', 'ACCEPTED', 'SUBMITTED', 'REJECTED'], { status: 'CANCELLED' }, 'TASK_CANCELLED', {}, 'TASK_CANCELLED');
  }

  // ───────────── helpers ─────────────

  /** A state change that only happens from the given statuses (conditional update: no races). */
  private async lawyerMove(lawyerId: string, taskId: string, from: TaskStatus[], data: Prisma.LawyerTaskUpdateManyMutationInput, action: string, meta: Record<string, string>) {
    return this.prisma.db.$transaction(async (tx) => {
      const n = await tx.lawyerTask.updateMany({ where: { id: taskId, lawyerId, status: { in: from } }, data });
      if (n.count === 0) {
        const exists = await tx.lawyerTask.findFirst({ where: { id: taskId, lawyerId }, select: { id: true } });
        if (!exists) throw notFound();
        throw conflict('TASK_STATE_CHANGED', 'This task has already moved on.');
      }
      await this.audit(tx, lawyerId, 'LAWYER', action, taskId, meta);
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
    tellLawyer: 'TASK_RETURNED' | 'TASK_CANCELLED' | null,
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
