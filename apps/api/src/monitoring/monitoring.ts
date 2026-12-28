import { statfs } from 'node:fs/promises';
import { Controller, Get, Inject, Injectable, Logger, Module, OnApplicationBootstrap } from '@nestjs/common';
import { Roles } from '../auth/decorators.js';
import { ENV, type Env } from '../config/env.js';
import { PrismaService } from '../core/prisma.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { QueueService, WATCH_QUEUE } from '../messaging/queue.service.js';
import { decideAlerts, evaluate, type AlertState, type Facts } from './checks.js';
import { serverErrorsInWindow } from './error-counter.js';

/**
 * Health watch: every 15 minutes (pg-boss) the checks in checks.ts run; a failing check emails
 * every active admin (again every 6 hours while it lasts) and a cleared one sends "back to
 * normal". The admin panel's System page shows the same checks live. A server that is down cannot
 * email: an outside uptime check covers that (infra/README.md).
 */
@Injectable()
export class MonitoringService implements OnApplicationBootstrap {
  private readonly log = new Logger('Monitoring');

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
    private readonly queue: QueueService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.queue.enabled) return;
    await this.queue.instance.schedule(WATCH_QUEUE, '*/15 * * * *', null, { tz: 'Asia/Kolkata' });
    await this.queue.instance.work(WATCH_QUEUE, { batchSize: 1, pollingIntervalSeconds: 30 }, async () => {
      await this.watch();
    });
  }

  /** What the checks measure right now. */
  async facts(now = new Date()): Promise<Facts> {
    const db = this.prisma.db;
    let dbMs: number | null = null;
    try {
      const t = performance.now();
      await db.$queryRaw`SELECT 1`;
      dbMs = Math.round(performance.now() - t);
    } catch {
      dbMs = null;
    }
    const safe = async <T>(f: () => Promise<T>, fallback: T) => (dbMs === null ? fallback : f().catch(() => fallback));
    const [failedMessages1h, heartbeats, lastReconcile] = await Promise.all([
      // index notification_logs(status, created_at)
      safe(() => db.notificationLog.count({ where: { status: 'FAILED', createdAt: { gte: new Date(now.getTime() - 3_600_000) } } }), 0),
      safe(() => db.systemHeartbeat.findMany({ select: { key: true, lastOkAt: true, lastFailAt: true, detail: true } }), []),
      safe(() => db.reconciliationRun.findFirst({ orderBy: { day: 'desc' }, select: { finishedAt: true, status: true } }), null),
    ]);
    let disk: Facts['disk'] = null;
    try {
      const s = await statfs(this.env.NODE_ENV === 'production' ? '/' : process.cwd());
      disk = { freeBytes: Number(s.bavail) * Number(s.bsize), totalBytes: Number(s.blocks) * Number(s.bsize) };
    } catch {
      disk = null;
    }
    return {
      now,
      dbMs,
      serverErrors15m: serverErrorsInWindow(now.getTime()),
      failedMessages1h,
      queueEnabled: this.queue.enabled,
      production: this.env.NODE_ENV === 'production',
      razorpay: !!(this.env.RAZORPAY_KEY_ID && this.env.RAZORPAY_KEY_SECRET),
      heartbeats: Object.fromEntries(heartbeats.map((h) => [h.key, h])),
      lastReconcile,
      disk,
      virusScan: !!this.env.CLAMAV_HOST,
    };
  }

  /** Admin panel: the checks now, plus the job heartbeats and alert state (no emails). */
  async status() {
    const f = await this.facts();
    const [alerts] = await Promise.all([this.prisma.db.systemAlert.findMany({ select: { key: true, firing: true, since: true, lastSentAt: true, detail: true } })]);
    return { checkedAt: f.now, checks: evaluate(f), heartbeats: f.heartbeats, alerts };
  }

  /** One watch round: evaluate, email what is due, remember what was sent. */
  async watch(now = new Date()) {
    const checks = evaluate(await this.facts(now));
    const db = this.prisma.db;
    const rows = await db.systemAlert.findMany({ select: { key: true, firing: true, lastSentAt: true } });
    const state = new Map<string, AlertState>(rows.map((r) => [r.key, r]));
    const decisions = decideAlerts(checks, state, now);

    for (const d of decisions) {
      const firing = d.kind === 'ALERT';
      const was = state.get(d.key);
      await db.systemAlert.upsert({
        where: { key: d.key },
        create: { key: d.key, firing, since: now, lastSentAt: now, detail: d.detail.slice(0, 300) },
        update: { firing, ...(firing && was?.firing ? {} : { since: now }), lastSentAt: now, detail: d.detail.slice(0, 300) },
        select: { key: true },
      });
      if (firing) this.log.warn(d.detail);
    }
    if (decisions.length) {
      const admins = await db.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } });
      for (const d of decisions) for (const a of admins) await this.notifications.accountUpdate(a.id, d.kind === 'ALERT' ? 'SYSTEM_ALERT' : 'SYSTEM_RESOLVED', undefined, d.detail);
    }
    return { checks, sent: decisions };
  }
}

@Roles('ADMIN')
@Controller('admin/system')
export class AdminSystemController {
  constructor(private readonly monitoring: MonitoringService) {}

  @Get()
  status() {
    return this.monitoring.status();
  }
}

/** Health watch and the admin System page. */
@Module({ controllers: [AdminSystemController], providers: [MonitoringService], exports: [MonitoringService] })
export class MonitoringModule {}
