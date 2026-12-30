import { recordHeartbeat } from '../monitoring/heartbeat.js';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '../core/prisma.service.js';
import { QueueService, RETENTION_QUEUE } from '../messaging/queue.service.js';
import { ObjectStorage } from '../storage/object-storage.js';

const DAY_MS = 86_400_000;
const ABANDONED_AFTER_MS = 30 * DAY_MS;
const BATCH = 200;
const MAX_BATCHES = 50;

export interface RetentionResult {
  /** unpaid orders untouched for 30 days, closed so their uploaded documents get a deletion date */
  abandonedOrders: number;
  documents: number;
  taskResults: number;
  otpChallenges: number;
  sessions: number;
  webhookEvents: number;
  notificationLogs: number;
}

/**
 * Deletes what the privacy notice promises to delete (docs/STANDARDS.md 1.5):
 * - customer documents once `delete_after` has passed (90 days after the order closes, or at once
 *   after erasure / consent withdrawal): the S3 object first, then the row;
 * - lawyers' result files of orders closed 90+ days ago, or of erased customers;
 * - spent login codes, old sessions, old webhook and notification records.
 * Runs every night at 02:30 India time on the queue, and on demand (`npm run retention:run`).
 */
@Injectable()
export class RetentionService implements OnApplicationBootstrap {
  private readonly log = new Logger('Retention');

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorage,
    private readonly queue: QueueService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.queue.enabled) return;
    await this.queue.instance.schedule(RETENTION_QUEUE, '30 2 * * *', null, { tz: 'Asia/Kolkata' });
    await this.queue.instance.work(RETENTION_QUEUE, { batchSize: 1, pollingIntervalSeconds: 60 }, async () => {
      await this.run();
    });
  }

  /** One clean-up run; its outcome is recorded for the health watch. */
  async run(now = new Date()): Promise<RetentionResult> {
    try {
      const r = await this.clean(now);
      await recordHeartbeat(this.prisma, 'retention', true, `unpaid orders closed ${r.abandonedOrders}, documents ${r.documents}, task files ${r.taskResults}, sessions ${r.sessions}`);
      return r;
    } catch (e) {
      await recordHeartbeat(this.prisma, 'retention', false, e instanceof Error ? e.name : 'error');
      throw e;
    }
  }

  private async clean(now: Date): Promise<RetentionResult> {
    const db = this.prisma.db;
    const result: RetentionResult = { abandonedOrders: 0, documents: 0, taskResults: 0, otpChallenges: 0, sessions: 0, webhookEvents: 0, notificationLogs: 0 };

    // Unpaid orders nobody touched for 30 days: closed, and their documents dated for deletion
    // like any closed order's (90 days). Index orders(state, last_activity_at).
    const abandonedBefore = new Date(now.getTime() - ABANDONED_AFTER_MS);
    for (let i = 0; i < MAX_BATCHES; i++) {
      const stale = await db.order.findMany({ where: { state: 'PAYMENT_PENDING', paidPaise: 0, lastActivityAt: { lt: abandonedBefore } }, take: BATCH, select: { id: true } });
      if (!stale.length) break;
      for (const o of stale) {
        await db.$transaction(async (tx) => {
          const closed = await tx.order.updateMany({ where: { id: o.id, state: 'PAYMENT_PENDING', paidPaise: 0 }, data: { state: 'CANCELLED', cancelledAt: now, lastActivityAt: now } });
          if (!closed.count) return;
          await tx.document.updateMany({ where: { orderId: o.id, deleteAfter: null }, data: { deleteAfter: new Date(now.getTime() + 90 * DAY_MS) } });
          await tx.orderEvent.create({ data: { orderId: o.id, type: 'ORDER_CANCELLED', params: { reason: 'NO_RESPONSE' } }, select: { id: true } });
          result.abandonedOrders++;
        });
      }
    }

    // Documents: index documents(delete_after). An S3 failure leaves the row for the next run.
    for (let i = 0; i < MAX_BATCHES; i++) {
      const due = await db.document.findMany({ where: { deleteAfter: { lte: now } }, take: BATCH, select: { id: true, s3Key: true } });
      if (!due.length) break;
      const gone = await this.deleteObjects(due.map((d) => ({ id: d.id, key: d.s3Key })));
      if (gone.length) result.documents += (await db.document.deleteMany({ where: { id: { in: gone } } })).count;
      if (gone.length < due.length) break; // storage trouble: try again tomorrow
    }

    // Lawyers' files of long-closed orders and of erased customers.
    const closedBefore = new Date(now.getTime() - 90 * DAY_MS);
    for (let i = 0; i < MAX_BATCHES; i++) {
      const due = await db.lawyerTask.findMany({
        where: {
          resultS3Key: { not: null },
          order: { OR: [{ completedAt: { lte: closedBefore } }, { cancelledAt: { lte: closedBefore } }, { customer: { erasedAt: { not: null } } }] },
        },
        take: BATCH,
        select: { id: true, resultS3Key: true },
      });
      if (!due.length) break;
      const gone = await this.deleteObjects(due.map((t) => ({ id: t.id, key: t.resultS3Key! })));
      if (gone.length) {
        result.taskResults += (await db.lawyerTask.updateMany({ where: { id: { in: gone } }, data: { resultS3Key: null, resultMimeType: null, resultSha256: null, resultSizeBytes: null } })).count;
      }
      if (gone.length < due.length) break;
    }

    const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);
    result.otpChallenges = (await db.otpChallenge.deleteMany({ where: { expiresAt: { lt: ago(1) } } })).count; // index otp_challenges(expires_at)
    await db.staffLoginFailure.deleteMany({ where: { createdAt: { lt: ago(1) } } }); // index staff_login_failures(created_at)
    result.sessions = (await db.session.deleteMany({ where: { OR: [{ expiresAt: { lt: ago(7) } }, { revokedAt: { lt: ago(7) } }] } })).count;
    result.webhookEvents = (await db.webhookEvent.deleteMany({ where: { processedAt: { lt: ago(90) } } })).count;
    result.notificationLogs = (await db.notificationLog.deleteMany({ where: { createdAt: { lt: ago(180) } } })).count;

    this.log.log(`Retention run: ${JSON.stringify(result)}`);
    return result;
  }

  /** Deletes S3 objects; returns the ids whose object is gone. */
  private async deleteObjects(items: { id: string; key: string }[]): Promise<string[]> {
    const settled = await Promise.allSettled(items.map((it) => this.storage.delete(it.key)));
    const failed = settled.filter((s) => s.status === 'rejected').length;
    if (failed) this.log.error(`Retention: ${failed} file(s) could not be deleted; will retry next run`);
    return items.filter((_, i) => settled[i]!.status === 'fulfilled').map((it) => it.id);
  }
}
