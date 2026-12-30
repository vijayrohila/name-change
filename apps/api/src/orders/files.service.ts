import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma, Role } from '@naamsaathi/db';
import { formatCaseNo, type DocumentMimeType, type FinishedFileIntent } from '@naamsaathi/shared';
import { PrismaService } from '../core/prisma.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { EXTENSION } from '../storage/file-type.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { UploadFlow } from '../storage/upload-flow.js';
import { assertCaseOf, caseOf } from './case-access.js';
import { lockOrder, type Tx } from './progress.js';

/** Download links (docs/STANDARDS.md 1.1: at most 5 minutes). */
const DOWNLOAD_SECONDS = 300;
const notFound = () => new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found.' });

/** Not replaced, deleted or past its retention date. */
export const currentFile = () => ({ OR: [{ deleteAfter: null }, { deleteAfter: { gt: new Date() } }] }) satisfies Prisma.OrderFileWhereInput;

/**
 * Finished papers: the case's lawyer uploads them (same checked S3 flow as customer documents), the
 * customer downloads them in My orders, the admin can look. One current file per kind.
 */
@Injectable()
export class FilesService {
  private readonly log = new Logger(FilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorage,
    private readonly uploads: UploadFlow,
    private readonly notifications: NotificationService,
  ) {}

  async begin(lawyerId: string, orderId: string, body: FinishedFileIntent) {
    await assertCaseOf(this.prisma.db, lawyerId, orderId);
    return this.uploads.begin({ scope: 'task', refId: orderId, userId: lawyerId, key: body.kind, mimeType: body.mimeType, fileName: body.fileName });
  }

  async save(lawyerId: string, orderId: string, uploadToken: string) {
    const t = this.uploads.open(uploadToken, { scope: 'task', refId: orderId, userId: lawyerId });
    await assertCaseOf(this.prisma.db, lawyerId, orderId);
    const file = await this.uploads.receive(t);
    let saved;
    try {
      saved = await this.prisma.db.$transaction(async (tx) => {
        await lockOrder(tx, orderId);
        await assertCaseOf(tx, lawyerId, orderId); // the case may have closed meanwhile
        const old = await this.retire(tx, { orderId, kind: t.k });
        const f = await tx.orderFile.create({
          data: { orderId, kind: t.k, s3Key: file.key, mimeType: file.mimeType, sizeBytes: file.sizeBytes, sha256: file.sha256, uploadedById: lawyerId },
          select: { id: true, kind: true },
        });
        await this.record(tx, lawyerId, orderId, 'FILE_ADDED', f);
        return { f, old };
      });
    } catch (e) {
      await this.uploads.discard(file.key);
      throw e;
    }
    // only now that the new file is safely saved
    await this.removeFiles(saved.old);
    await this.notifications.orderUpdate(orderId, 'FILE_READY');
    return saved.f;
  }

  async remove(lawyerId: string, orderId: string, fileId: string) {
    const old = await this.prisma.db.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      await assertCaseOf(tx, lawyerId, orderId);
      const f = await tx.orderFile.findFirst({ where: { id: fileId, orderId, ...currentFile() }, select: { id: true, kind: true } });
      if (!f) throw notFound();
      const gone = await this.retire(tx, { orderId, kind: f.kind });
      await this.record(tx, lawyerId, orderId, 'FILE_REMOVED', f);
      return gone;
    });
    await this.removeFiles(old);
    return { deleted: true };
  }

  /** Customer: own order; lawyer: the case they work on; admin: any. Staff views are audited. */
  async downloadUrl(viewer: { id: string; role: Role }, orderId: string, fileId: string) {
    const db = this.prisma.db;
    const f = await db.orderFile.findFirst({
      where: { id: fileId, orderId, ...currentFile(), ...(viewer.role !== 'ADMIN' && { order: viewer.role === 'LAWYER' ? caseOf(viewer.id) : { customerId: viewer.id } }) },
      select: { s3Key: true, mimeType: true, kind: true, order: { select: { caseNumber: true } } },
    });
    if (!f) throw notFound();
    if (viewer.role !== 'CUSTOMER') {
      await db.auditLog.create({ data: { actorId: viewer.id, actorRole: viewer.role, action: 'FILE_VIEWED', entity: 'order_file', entityId: fileId, metadata: { orderId } }, select: { id: true } });
    }
    const url = await this.storage.presignDownload({
      key: f.s3Key,
      // no personal data in the name: NS-1001-gazette.pdf
      fileName: `${formatCaseNo(f.order.caseNumber)}-${f.kind.toLowerCase()}.${EXTENSION[f.mimeType as DocumentMimeType] ?? 'bin'}`,
      contentType: f.mimeType,
      expiresSeconds: DOWNLOAD_SECONDS,
    });
    return { url, expiresAt: new Date(Date.now() + DOWNLOAD_SECONDS * 1000) };
  }

  // ───────────── helpers ─────────────

  private async retire(tx: Tx, where: { orderId: string; kind: string }) {
    const old = await tx.orderFile.findMany({ where, select: { id: true, s3Key: true } }); // index order_files(order_id)
    if (old.length) await tx.orderFile.updateMany({ where: { id: { in: old.map((f) => f.id) } }, data: { deleteAfter: new Date() } });
    return old;
  }

  private async record(tx: Tx, lawyerId: string, orderId: string, action: 'FILE_ADDED' | 'FILE_REMOVED', f: { id: string; kind: string }) {
    const who = { actorId: lawyerId, actorRole: 'LAWYER' as const };
    await tx.orderEvent.create({ data: { orderId, type: action, isPublic: action === 'FILE_ADDED', ...who, params: { kind: f.kind } }, select: { id: true } });
    await tx.auditLog.create({ data: { ...who, action, entity: 'order_file', entityId: f.id, metadata: { orderId, kind: f.kind } }, select: { id: true } });
    await tx.order.update({ where: { id: orderId }, data: { lastActivityAt: new Date() }, select: { id: true } });
  }

  /** After the commit: the S3 object first, then the row; what fails now, the nightly clean-up finishes. */
  private async removeFiles(files: { id: string; s3Key: string }[]): Promise<void> {
    for (const f of files) {
      try {
        await this.storage.delete(f.s3Key);
        await this.prisma.db.orderFile.deleteMany({ where: { id: f.id } });
      } catch (e) {
        this.log.warn(`Old file ${f.id} not removed yet (${e instanceof Error ? e.name : 'error'}); the nightly clean-up will retry`);
      }
    }
  }
}
