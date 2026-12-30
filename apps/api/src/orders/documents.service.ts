import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type Role } from '@naamsaathi/db';
import {
  documentsForCase,
  formatCaseNo,
  MAX_DOCUMENT_REVISIONS,
  OPEN_ORDER_STATES,
  type DocumentMimeType,
  type PageQuery,
  type UploadIntent,
} from '@naamsaathi/shared';
import { CatalogueService, type ServiceView } from '../catalogue/catalogue.service.js';
import { AAD, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { afterCursor, decodeCursor, encodeCursor } from '../portals/cursor.js';
import { EXTENSION } from '../storage/file-type.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { UploadFlow } from '../storage/upload-flow.js';
import { advanceIfReady, backToDocumentsIfNeeded, lockOrder, type Tx } from './progress.js';

/** Download links (docs/STANDARDS.md 1.1: at most 5 minutes). */
const DOWNLOAD_SECONDS = 300;

const bad = (code: string, message: string) => new BadRequestException({ code, message });
const notFound = () => new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Document not found.' });
const isOpen = (state: string) => (OPEN_ORDER_STATES as readonly string[]).includes(state);

/**
 * Customer documents. Uploads go straight from the browser to private S3 and are checked before
 * they are accepted (UploadFlow); accepted files live under docs/<order>/.
 */
@Injectable()
export class DocumentsService {
  private readonly log = new Logger(DocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly catalogue: CatalogueService,
    private readonly storage: ObjectStorage,
    private readonly notifications: NotificationService,
    private readonly uploads: UploadFlow,
  ) {}

  // ───────────── customer: upload ─────────────

  async createUpload(customerId: string, orderId: string, body: UploadIntent) {
    const { service, order } = await this.ownedOpenOrder(customerId, orderId);
    this.checklistItem(service, order.caseType, body.docTypeKey);
    await this.assertCanUpload(this.prisma.db, orderId, body.docTypeKey);

    return this.uploads.begin({ scope: 'doc', refId: orderId, userId: customerId, key: body.docTypeKey, mimeType: body.mimeType, fileName: body.fileName });
  }

  async completeUpload(customerId: string, orderId: string, uploadToken: string) {
    const t = this.uploads.open(uploadToken, { scope: 'doc', refId: orderId, userId: customerId });
    const { service, order } = await this.ownedOpenOrder(customerId, orderId);
    this.checklistItem(service, order.caseType, t.k);
    const file = await this.uploads.receive(t);

    try {
      const doc = await this.prisma.db.$transaction(async (tx) => {
        await lockOrder(tx, orderId);
        const fresh = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { state: true } });
        if (!isOpen(fresh.state)) throw new ConflictException({ code: 'ORDER_CLOSED', message: 'This order no longer accepts documents.' });
        const last = await this.assertCanUpload(tx, orderId, t.k);

        // A newer upload replaces one still waiting for review, so the team never checks a stale file.
        if (last?.status === 'UNDER_REVIEW') {
          await tx.document.updateMany({ where: { orderId, docTypeKey: t.k, status: 'UNDER_REVIEW' }, data: { status: 'SUPERSEDED' } });
        }
        const created = await tx.document.create({
          data: {
            orderId,
            docTypeKey: t.k,
            revision: (last?.revision ?? 0) + 1,
            s3Key: file.key,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
            sha256: file.sha256,
            originalNameEnc: this.crypto.encryptString(file.fileName, AAD.documentName),
            uploadedById: customerId,
          },
          select: { id: true, docTypeKey: true, revision: true, status: true, mimeType: true, sizeBytes: true, createdAt: true },
        });
        await tx.orderEvent.create({
          data: { orderId, type: 'DOCUMENT_UPLOADED', actorId: customerId, actorRole: 'CUSTOMER', params: { docTypeKey: t.k, revision: created.revision } },
          select: { id: true },
        });
        await tx.order.update({ where: { id: orderId }, data: { lastActivityAt: new Date() }, select: { id: true } });
        const stageKey = await advanceIfReady(tx, service, orderId);
        return { ...created, orderStageKey: stageKey };
      });
      return doc;
    } catch (e) {
      // Same token sent twice at once: the other request saved this file, so keep the object.
      const duplicate = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
      if (!duplicate) await this.uploads.discard(file.key);
      if (duplicate) throw new ConflictException({ code: 'ALREADY_SAVED', message: 'This file was already saved.' });
      throw e;
    }
  }

  // ───────────── download (customer: own orders; admin: any) ─────────────

  async downloadUrl(viewer: { id: string; role: Role }, orderId: string, documentId: string) {
    const db = this.prisma.db;
    const doc = await db.document.findFirst({
      where: { id: documentId, orderId, ...(viewer.role === 'CUSTOMER' && { order: { customerId: viewer.id } }) },
      select: { s3Key: true, mimeType: true, docTypeKey: true, revision: true, order: { select: { caseNumber: true } } },
    });
    if (!doc) throw notFound();
    if (viewer.role !== 'CUSTOMER') {
      await db.auditLog.create({
        data: { actorId: viewer.id, actorRole: viewer.role, action: 'DOCUMENT_VIEWED', entity: 'document', entityId: documentId, metadata: { orderId } },
        select: { id: true },
      });
    }
    // The download name carries no personal data: NS-1001-id_proof_old_name-r2.pdf
    const ext = EXTENSION[doc.mimeType as DocumentMimeType] ?? 'bin';
    const url = await this.storage.presignDownload({
      key: doc.s3Key,
      fileName: `${formatCaseNo(doc.order.caseNumber)}-${doc.docTypeKey}-r${doc.revision}.${ext}`,
      contentType: doc.mimeType,
      expiresSeconds: DOWNLOAD_SECONDS,
    });
    return { url, expiresAt: new Date(Date.now() + DOWNLOAD_SECONDS * 1000) };
  }

  // ───────────── admin: review ─────────────

  /** Oldest first. Partial index documents_under_review_idx (created_at) WHERE status = 'UNDER_REVIEW'. */
  async reviewQueue(q: PageQuery) {
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    const rows = await this.prisma.db.document.findMany({
      where: {
        status: 'UNDER_REVIEW',
        ...(after && afterCursor(after, 'asc')),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: q.limit + 1,
      select: {
        id: true,
        docTypeKey: true,
        revision: true,
        mimeType: true,
        sizeBytes: true,
        createdAt: true,
        order: { select: { id: true, caseNumber: true, serviceId: true } },
      },
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    // names from the catalogue cache (no extra query per row)
    const services = new Map(await Promise.all([...new Set(page.map((d) => d.order.serviceId))].map(async (id) => [id, await this.catalogue.get(id, { includeInactive: true })] as const)));
    return {
      items: page.map((d) => {
        const svc = services.get(d.order.serviceId);
        return {
        id: d.id,
        orderId: d.order.id,
        caseNo: formatCaseNo(d.order.caseNumber),
        serviceId: d.order.serviceId,
        serviceName: svc?.name.en ?? d.order.serviceId,
        docTypeKey: d.docTypeKey,
        docLabel: svc?.config.documents.find((x) => x.key === d.docTypeKey)?.label.en ?? null,
        revision: d.revision,
        mimeType: d.mimeType,
        sizeBytes: d.sizeBytes,
        uploadedAt: d.createdAt,
        };
      }),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  verify(admin: { id: string }, documentId: string) {
    return this.review(admin, documentId, { verdict: 'VERIFIED' });
  }

  reject(admin: { id: string }, documentId: string, reason: string) {
    return this.review(admin, documentId, { verdict: 'REJECTED', reason });
  }

  private async review(admin: { id: string }, documentId: string, decision: { verdict: 'VERIFIED' } | { verdict: 'REJECTED'; reason: string }) {
    const db = this.prisma.db;
    const found = await db.document.findUnique({ where: { id: documentId }, select: { orderId: true, order: { select: { serviceId: true } } } });
    if (!found) throw notFound();
    const service = await this.catalogue.get(found.order.serviceId, { includeInactive: true });
    if (!service) throw new ConflictException({ code: 'SERVICE_CONFIG_MISSING', message: 'The service for this order is not configured.' });

    const result = await db.$transaction(async (tx) => {
      await lockOrder(tx, found.orderId);
      const doc = await tx.document.findUniqueOrThrow({ where: { id: documentId }, select: { status: true, docTypeKey: true } });
      if (doc.status !== 'UNDER_REVIEW') {
        throw new ConflictException({ code: 'NOT_UNDER_REVIEW', message: 'This document has already been reviewed or replaced.' });
      }
      const now = new Date();
      await tx.document.update({
        where: { id: documentId },
        data: {
          status: decision.verdict,
          verifiedById: admin.id,
          verifiedAt: now,
          ...(decision.verdict === 'REJECTED' && { rejectReasonEnc: this.crypto.encryptString(decision.reason, AAD.documentRejectReason) }),
        },
        select: { id: true },
      });
      const type = decision.verdict === 'VERIFIED' ? 'DOCUMENT_VERIFIED' : 'DOCUMENT_REJECTED';
      await tx.orderEvent.create({
        data: { orderId: found.orderId, type, actorId: admin.id, actorRole: 'ADMIN', params: { docTypeKey: doc.docTypeKey } },
        select: { id: true },
      });
      // Audit metadata: IDs and keys only; the rejection reason stays encrypted on the document.
      await tx.auditLog.create({
        data: { actorId: admin.id, actorRole: 'ADMIN', action: type, entity: 'document', entityId: documentId, metadata: { orderId: found.orderId, docTypeKey: doc.docTypeKey } },
        select: { id: true },
      });
      await tx.order.update({ where: { id: found.orderId }, data: { lastActivityAt: now }, select: { id: true } });
      const stageKey =
        decision.verdict === 'VERIFIED'
          ? await advanceIfReady(tx, service, found.orderId)
          : await backToDocumentsIfNeeded(tx, service, found.orderId, { id: admin.id, role: 'ADMIN' });
      return { id: documentId, status: decision.verdict, orderStageKey: stageKey };
    });
    if (decision.verdict === 'REJECTED') await this.notifications.orderUpdate(found.orderId, 'DOCUMENT_REJECTED');
    return result;
  }

  // ───────────── helpers ─────────────

  private async ownedOpenOrder(customerId: string, orderId: string): Promise<{ service: ServiceView; order: { caseType: string | null } }> {
    const order = await this.prisma.db.order.findFirst({
      where: { id: orderId, customerId },
      select: { state: true, serviceId: true, caseType: true },
    });
    if (!order) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    if (!isOpen(order.state)) throw new ConflictException({ code: 'ORDER_CLOSED', message: 'This order no longer accepts documents.' });
    const service = await this.catalogue.get(order.serviceId, { includeInactive: true });
    if (!service) throw new ConflictException({ code: 'SERVICE_CONFIG_MISSING', message: 'The service for this order is not configured.' });
    return { service, order };
  }

  private checklistItem(service: ServiceView, caseType: string | null, key: string) {
    const item = documentsForCase(service.config.documents, caseType).find((d) => d.key === key);
    if (!item) throw bad('UNKNOWN_DOCUMENT_TYPE', 'This document is not on the checklist for this order.');
    return item;
  }

  /** The newest upload of this item, after checking another upload is allowed. */
  private async assertCanUpload(db: Tx, orderId: string, docTypeKey: string) {
    // unique index documents(order_id, doc_type_key, revision)
    const last = await db.document.findFirst({
      where: { orderId, docTypeKey },
      orderBy: { revision: 'desc' },
      select: { revision: true, status: true },
    });
    if (last?.status === 'VERIFIED') {
      throw new ConflictException({ code: 'DOCUMENT_ALREADY_VERIFIED', message: 'This document is already verified.' });
    }
    if ((last?.revision ?? 0) >= MAX_DOCUMENT_REVISIONS) {
      throw new HttpException({ code: 'TOO_MANY_UPLOADS', message: 'Too many uploads for this document. Please contact us.' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    return last;
  }
}
