import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { draftKindsForPlan, formatCaseNo, type CreateDraft } from '@naamsaathi/shared';
import { CatalogueService } from '../catalogue/catalogue.service.js';
import { AAD, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { draftFileName, renderDraftPdf } from './draft-pdf.js';
import { assertCaseOf, caseOf, tellCaseLawyer } from './case-access.js';
import { advanceIfReady, lockOrder } from './progress.js';

const ACTIVE = ['IN_PROGRESS', 'ON_HOLD'];

/**
 * Drafts the customer reads before anything is printed (affidavit, newspaper ad, agreement,
 * notice). Text is stored encrypted. A new version replaces one still waiting; once the customer
 * approves a kind it is locked (docs/FLOW.md 7: "Lock the order after approval").
 */
@Injectable()
export class DraftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly catalogue: CatalogueService,
    private readonly notifications: NotificationService,
  ) {}

  // ───────────── the case's lawyer ─────────────

  async create(lawyerId: string, orderId: string, body: CreateDraft) {
    const db = this.prisma.db;
    const order = await db.order.findFirst({ where: { id: orderId, ...caseOf(lawyerId) }, select: { serviceId: true, state: true, plan: { select: { code: true } } } });
    if (!order) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    if (!ACTIVE.includes(order.state)) throw new ConflictException({ code: 'ORDER_NOT_ACTIVE', message: 'Drafts can be added to paid, open orders only.' });
    const service = await this.catalogue.get(order.serviceId, { includeInactive: true });
    const kinds = service ? draftKindsForPlan(service.config.stages, order.plan?.code ?? null) : [];
    if (!kinds.some((k) => k.key === body.kind)) throw new BadRequestException({ code: 'UNKNOWN_DRAFT_KIND', message: 'This order has no draft of that kind.' });

    const draft = await db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      await assertCaseOf(tx, lawyerId, orderId);
      const last = await tx.draft.findFirst({ where: { orderId, kind: body.kind }, orderBy: { version: 'desc' }, select: { version: true, status: true } });
      if (last?.status === 'APPROVED') throw new ConflictException({ code: 'DRAFT_LOCKED', message: 'The customer has already approved this draft.' });
      await tx.draft.updateMany({ where: { orderId, kind: body.kind, status: { in: ['AWAITING_APPROVAL', 'CHANGES_REQUESTED'] } }, data: { status: 'SUPERSEDED' } });
      const d = await tx.draft.create({
        data: { orderId, kind: body.kind, version: (last?.version ?? 0) + 1, bodyEnc: this.crypto.encryptString(body.body, AAD.draftBody), createdById: lawyerId },
        select: { id: true, kind: true, version: true, status: true, createdAt: true },
      });
      await tx.orderEvent.create({ data: { orderId, type: 'DRAFT_READY', actorId: lawyerId, actorRole: 'LAWYER', params: { kind: d.kind, version: d.version } }, select: { id: true } });
      await tx.auditLog.create({ data: { actorId: lawyerId, actorRole: 'LAWYER', action: 'DRAFT_CREATED', entity: 'draft', entityId: d.id, metadata: { orderId, kind: d.kind, version: d.version } }, select: { id: true } });
      await tx.order.update({ where: { id: orderId }, data: { lastActivityAt: new Date() }, select: { id: true } });
      return d;
    });
    await this.notifications.orderUpdate(orderId, 'DRAFT_READY');
    return draft;
  }

  // ───────────── customer ─────────────

  approve(customerId: string, orderId: string, draftId: string) {
    return this.decide(customerId, orderId, draftId, { verdict: 'APPROVED' });
  }

  requestChanges(customerId: string, orderId: string, draftId: string, message: string) {
    return this.decide(customerId, orderId, draftId, { verdict: 'CHANGES_REQUESTED', message });
  }

  // ───────────── print-ready PDF ─────────────

  /**
   * A draft as a print-ready PDF. Customer: own order only, the versions they were shown (not
   * superseded ones). The case's lawyer and the admin: any version, with optional space for the e-stamp header; audited.
   * Not-approved drafts carry a "DRAFT – NOT APPROVED" mark.
   */
  async pdf(viewer: { id: string; role: 'CUSTOMER' | 'LAWYER' | 'ADMIN' }, orderId: string, draftId: string, topSpaceMm?: number): Promise<{ fileName: string; pdf: Buffer }> {
    const db = this.prisma.db;
    const d = await db.draft.findFirst({
      where: { id: draftId, orderId, ...(viewer.role === 'LAWYER' && { order: caseOf(viewer.id) }), ...(viewer.role === 'CUSTOMER' && { order: { customerId: viewer.id }, status: { in: ['AWAITING_APPROVAL', 'CHANGES_REQUESTED', 'APPROVED'] } }) },
      select: { kind: true, version: true, status: true, bodyEnc: true, order: { select: { caseNumber: true } } },
    });
    if (!d?.bodyEnc) throw new NotFoundException({ code: 'DRAFT_NOT_FOUND', message: 'Draft not found.' });
    if (viewer.role !== 'CUSTOMER') {
      await db.auditLog.create({ data: { actorId: viewer.id, actorRole: viewer.role, action: 'DRAFT_PDF_VIEWED', entity: 'draft', entityId: draftId, metadata: { orderId } }, select: { id: true } });
    }
    const caseNo = formatCaseNo(d.order.caseNumber);
    const pdf = await renderDraftPdf({
      body: this.crypto.decryptString(d.bodyEnc, AAD.draftBody),
      title: `${d.kind} (${caseNo}), version ${d.version}`,
      approved: d.status === 'APPROVED',
      topSpaceMm: viewer.role === 'CUSTOMER' ? 0 : topSpaceMm,
    });
    return { fileName: draftFileName(caseNo, d.kind, d.version), pdf };
  }

  private async decide(customerId: string, orderId: string, draftId: string, decision: { verdict: 'APPROVED' } | { verdict: 'CHANGES_REQUESTED'; message: string }) {
    const db = this.prisma.db;
    // Ownership is part of the query: someone else's draft looks exactly like a missing one.
    const found = await db.draft.findFirst({ where: { id: draftId, orderId, order: { customerId } }, select: { order: { select: { serviceId: true } } } });
    if (!found) throw new NotFoundException({ code: 'DRAFT_NOT_FOUND', message: 'Draft not found.' });
    const service = await this.catalogue.get(found.order.serviceId, { includeInactive: true });

    const result = await db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      const d = await tx.draft.findUniqueOrThrow({ where: { id: draftId }, select: { status: true, kind: true, version: true } });
      if (d.status !== 'AWAITING_APPROVAL') throw new ConflictException({ code: 'DRAFT_NOT_AWAITING', message: 'This draft is not waiting for your answer.' });
      const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { state: true } });
      if (order.state !== 'IN_PROGRESS') throw new ConflictException({ code: 'ORDER_NOT_ACTIVE', message: 'This order is not active right now.' });

      const now = new Date();
      await tx.draft.update({
        where: { id: draftId },
        data:
          decision.verdict === 'APPROVED'
            ? { status: 'APPROVED', approvedAt: now }
            : { status: 'CHANGES_REQUESTED', changeRequestEnc: this.crypto.encryptString(decision.message, AAD.draftChangeRequest) },
        select: { id: true },
      });
      await tx.orderEvent.create({
        data: {
          orderId,
          type: decision.verdict === 'APPROVED' ? 'DRAFT_APPROVED' : 'DRAFT_CHANGES_REQUESTED',
          actorId: customerId,
          actorRole: 'CUSTOMER',
          params: { kind: d.kind, version: d.version },
        },
        select: { id: true },
      });
      await tx.order.update({ where: { id: orderId }, data: { lastActivityAt: now }, select: { id: true } });
      const stageKey = decision.verdict === 'APPROVED' && service ? await advanceIfReady(tx, service, orderId) : null;
      return { id: draftId, status: decision.verdict, orderStageKey: stageKey };
    });
    await tellCaseLawyer(db, this.notifications, orderId);
    return result;
  }
}
