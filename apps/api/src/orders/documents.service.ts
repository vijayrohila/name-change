import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type Role } from '@naamsaathi/db';
import {
  documentsForCase,
  formatCaseNo,
  MAX_DOCUMENT_REVISIONS,
  OPEN_ORDER_STATES,
  type DocumentMimeType,
  type UploadIntent,
} from '@naamsaathi/shared';
import { CatalogueService, type ServiceView } from '../catalogue/catalogue.service.js';
import { AAD, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { EXTENSION } from '../storage/file-type.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { UploadFlow } from '../storage/upload-flow.js';
import { assertConsent, caseOf, tellCaseLawyer } from './case-access.js';
import { advanceIfReady, backToDocumentsIfNeeded, lockOrder, type Tx } from './progress.js';

/** Download links (docs/STANDARDS.md 1.1: at most 5 minutes). */
const DOWNLOAD_SECONDS = 300;

const bad = (code: string, message: string) => new BadRequestException({ code, message });
const notFound = () => new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Document not found.' });
const isOpen = (state: string) => (OPEN_ORDER_STATES as readonly string[]).includes(state);

/**
 * Customer documents. Uploads go straight from the browser to private S3 and are checked before
 * they are accepted (UploadFlow); accepted files live under docs/<order>/.
 *
 * Only the current file of each checklist item is kept. A replaced or deleted one is marked
 * SUPERSEDED with `delete_after` = now inside the transaction, then its S3 object and row are
 * removed at once; if S3 does not answer, the nightly retention run finishes the job.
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
    await assertConsent(this.prisma.db, customerId);
    await this.assertCanUpload(this.prisma.db, orderId, body.docTypeKey);

    return this.uploads.begin({ scope: 'doc', refId: orderId, userId: customerId, key: body.docTypeKey, mimeType: body.mimeType, fileName: body.fileName });
  }

  async completeUpload(customerId: string, orderId: string, uploadToken: string) {
    const t = this.uploads.open(uploadToken, { scope: 'doc', refId: orderId, userId: customerId });
    const { service, order } = await this.ownedOpenOrder(customerId, orderId);
    this.checklistItem(service, order.caseType, t.k);
    await assertConsent(this.prisma.db, customerId); // before the file is kept
    const file = await this.uploads.receive(t);

    try {
      const { old, ...doc } = await this.prisma.db.$transaction(async (tx) => {
        await lockOrder(tx, orderId);
        await assertConsent(tx, customerId); // it may have been withdrawn meanwhile
        const fresh = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { state: true } });
        if (!isOpen(fresh.state)) throw new ConflictException({ code: 'ORDER_CLOSED', message: 'This order no longer accepts documents.' });
        const revision = await this.assertCanUpload(tx, orderId, t.k);

        // The new upload replaces every earlier one (waiting for review or rejected).
        const replaced = await this.supersede(tx, { orderId, docTypeKey: t.k });
        const created = await tx.document.create({
          data: {
            orderId,
            docTypeKey: t.k,
            revision,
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
        return { ...created, orderStageKey: stageKey, old: replaced };
      });
      // only now that the new file is safely saved
      await this.removeFiles(old);
      if (doc.orderStageKey) await tellCaseLawyer(this.prisma.db, this.notifications, orderId); // everything is in: check it
      return doc;
    } catch (e) {
      // Same token sent twice at once: the other request saved this file, so keep the object.
      const duplicate = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
      if (!duplicate) await this.uploads.discard(file.key);
      if (duplicate) throw new ConflictException({ code: 'ALREADY_SAVED', message: 'This file was already saved.' });
      throw e;
    }
  }

  // ───────────── customer: delete ─────────────

  /** Removes a file the customer uploaded, for good. Not once it is verified: the case relies on it. */
  async remove(customerId: string, orderId: string, documentId: string) {
    const { service, order } = await this.ownedOpenOrder(customerId, orderId);
    const { old, ...result } = await this.prisma.db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      const fresh = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { state: true } });
      if (!isOpen(fresh.state)) throw new ConflictException({ code: 'ORDER_CLOSED', message: 'This order no longer accepts changes to documents.' });
      const doc = await tx.document.findFirst({ where: { id: documentId, orderId, status: { not: 'SUPERSEDED' } }, select: { status: true, docTypeKey: true } });
      if (!doc) throw notFound();
      if (doc.status === 'VERIFIED') throw new ConflictException({ code: 'DOCUMENT_ALREADY_VERIFIED', message: 'This document is already verified.' });

      const removed = await this.supersede(tx, { orderId, docTypeKey: doc.docTypeKey });
      const actor = { id: customerId, role: 'CUSTOMER' as const };
      await tx.orderEvent.create({ data: { orderId, type: 'DOCUMENT_DELETED', actorId: actor.id, actorRole: actor.role, params: { docTypeKey: doc.docTypeKey } }, select: { id: true } });
      await tx.order.update({ where: { id: orderId }, data: { lastActivityAt: new Date() }, select: { id: true } });
      // a required document is missing again: the tracker goes back to "upload documents"
      const required = documentsForCase(service.config.documents, order.caseType).some((d) => d.key === doc.docTypeKey && !d.optional);
      const stageKey = required ? await backToDocumentsIfNeeded(tx, service, orderId, actor) : null;
      return { deleted: true, orderStageKey: stageKey, old: removed };
    });
    await this.removeFiles(old);
    return result;
  }

  // ───────────── download (customer: own orders; lawyer: the case they work on; admin: any) ─────────────

  async downloadUrl(viewer: { id: string; role: Role }, orderId: string, documentId: string) {
    const db = this.prisma.db;
    const doc = await db.document.findFirst({
      where: { id: documentId, orderId, status: { not: 'SUPERSEDED' }, ...(viewer.role !== 'ADMIN' && { order: viewer.role === 'LAWYER' ? caseOf(viewer.id) : { customerId: viewer.id } }) },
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

  // ───────────── the case's lawyer: review ─────────────

  verify(lawyerId: string, orderId: string, documentId: string) {
    return this.review(lawyerId, orderId, documentId, { verdict: 'VERIFIED' });
  }

  reject(lawyerId: string, orderId: string, documentId: string, reason: string) {
    return this.review(lawyerId, orderId, documentId, { verdict: 'REJECTED', reason });
  }

  private async review(lawyerId: string, orderId: string, documentId: string, decision: { verdict: 'VERIFIED' } | { verdict: 'REJECTED'; reason: string }) {
    const db = this.prisma.db;
    const found = await db.document.findFirst({ where: { id: documentId, orderId, order: caseOf(lawyerId) }, select: { order: { select: { serviceId: true } } } });
    if (!found) throw this.gone();
    const service = await this.catalogue.get(found.order.serviceId, { includeInactive: true });
    if (!service) throw new ConflictException({ code: 'SERVICE_CONFIG_MISSING', message: 'The service for this order is not configured.' });

    const result = await db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      const doc = await tx.document.findFirst({ where: { id: documentId, order: caseOf(lawyerId) }, select: { status: true, docTypeKey: true } });
      if (!doc) throw this.gone(); // replaced or deleted by the customer a moment ago
      if (doc.status !== 'UNDER_REVIEW') {
        throw new ConflictException({ code: 'NOT_UNDER_REVIEW', message: 'This document has already been reviewed or replaced.' });
      }
      const now = new Date();
      await tx.document.update({
        where: { id: documentId },
        data: {
          status: decision.verdict,
          verifiedById: lawyerId,
          verifiedAt: now,
          ...(decision.verdict === 'REJECTED' && { rejectReasonEnc: this.crypto.encryptString(decision.reason, AAD.documentRejectReason) }),
        },
        select: { id: true },
      });
      const type = decision.verdict === 'VERIFIED' ? 'DOCUMENT_VERIFIED' : 'DOCUMENT_REJECTED';
      await tx.orderEvent.create({
        data: { orderId: orderId, type, actorId: lawyerId, actorRole: 'LAWYER', params: { docTypeKey: doc.docTypeKey } },
        select: { id: true },
      });
      // Audit metadata: IDs and keys only; the rejection reason stays encrypted on the document.
      await tx.auditLog.create({
        data: { actorId: lawyerId, actorRole: 'LAWYER', action: type, entity: 'document', entityId: documentId, metadata: { orderId: orderId, docTypeKey: doc.docTypeKey } },
        select: { id: true },
      });
      await tx.order.update({ where: { id: orderId }, data: { lastActivityAt: now }, select: { id: true } });
      const stageKey =
        decision.verdict === 'VERIFIED'
          ? await advanceIfReady(tx, service, orderId)
          : await backToDocumentsIfNeeded(tx, service, orderId, { id: lawyerId, role: 'LAWYER' });
      return { id: documentId, status: decision.verdict, orderStageKey: stageKey };
    });
    if (decision.verdict === 'REJECTED') await this.notifications.orderUpdate(orderId, 'DOCUMENT_REJECTED');
    return result;
  }

  // ───────────── helpers ─────────────

  private gone() {
    return new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'The customer has replaced or deleted this document. Refresh the page.' });
  }

  /** Marks every unverified file of one checklist item for removal. Inside lockOrder. */
  private async supersede(tx: Tx, where: { orderId: string; docTypeKey: string }): Promise<{ id: string; s3Key: string }[]> {
    const old = await tx.document.findMany({ where: { ...where, status: { not: 'VERIFIED' } }, select: { id: true, s3Key: true } });
    if (old.length) await tx.document.updateMany({ where: { id: { in: old.map((d) => d.id) } }, data: { status: 'SUPERSEDED', deleteAfter: new Date() } });
    return old;
  }

  /** After the commit: the S3 object first, then the row. Never fails the customer's request. */
  private async removeFiles(files: { id: string; s3Key: string }[]): Promise<void> {
    for (const f of files) {
      try {
        await this.storage.delete(f.s3Key);
        await this.prisma.db.document.deleteMany({ where: { id: f.id } });
      } catch (e) {
        this.log.warn(`Old document ${f.id} not removed yet (${e instanceof Error ? e.name : 'error'}); the nightly clean-up will retry`);
      }
    }
  }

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

  /** The number of the next upload of this item, after checking another one is allowed. */
  private async assertCanUpload(db: Tx, orderId: string, docTypeKey: string): Promise<number> {
    // unique index documents(order_id, doc_type_key, revision)
    const last = await db.document.findFirst({
      where: { orderId, docTypeKey },
      orderBy: { revision: 'desc' },
      select: { revision: true, status: true },
    });
    if (last?.status === 'VERIFIED') {
      throw new ConflictException({ code: 'DOCUMENT_ALREADY_VERIFIED', message: 'This document is already verified.' });
    }
    // Rows of replaced and deleted files are gone, so uploads are counted from the order's history
    // (index order_events(order_id, created_at)): deleting does not reset the limit.
    const uploads = await db.orderEvent.count({ where: { orderId, type: 'DOCUMENT_UPLOADED', params: { path: ['docTypeKey'], equals: docTypeKey } } });
    const used = Math.max(uploads, last?.revision ?? 0);
    if (used >= MAX_DOCUMENT_REVISIONS) {
      throw new HttpException({ code: 'TOO_MANY_UPLOADS', message: 'Too many uploads for this document. Please contact us.' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    return used + 1;
  }
}
