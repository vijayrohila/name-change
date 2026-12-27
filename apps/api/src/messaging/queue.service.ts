import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { PgBoss } from 'pg-boss';
import { ENV, type Env } from '../config/env.js';

export const OTP_QUEUE = 'otp-send';
export const ORDER_UPDATE_QUEUE = 'order-update';
export const RETENTION_QUEUE = 'retention';
export const RECONCILE_QUEUE = 'reconcile';
export const WATCH_QUEUE = 'health-watch';

/**
 * pg-boss runs the background queue on our own PostgreSQL (schema "pgboss"): no Redis, no extra
 * server, nothing extra to pay for (docs/STANDARDS.md section 3).
 */
@Injectable()
export class QueueService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('Queue');
  private boss: PgBoss | null = null;

  constructor(@Inject(ENV) private readonly env: Env) {}

  get enabled(): boolean {
    return this.env.QUEUE_ENABLED;
  }

  get instance(): PgBoss {
    if (!this.boss) throw new Error('Queue is not running');
    return this.boss;
  }

  async onModuleInit(): Promise<void> {
    if (!this.enabled) return;
    this.boss = new PgBoss({
      connectionString: this.env.DATABASE_URL,
      schema: 'pgboss',
      max: 3,
      application_name: 'naamsaathi-queue',
      // wake the worker the moment a job is added (login codes should arrive in seconds)
      useListenNotify: true,
    });
    this.boss.on('error', (e: unknown) => this.log.error(`pg-boss: ${e instanceof Error ? e.name : 'error'}`));
    await this.boss.start();
    await this.boss.createQueue(OTP_QUEUE, {
      retryLimit: 3,
      retryDelay: 2,
      retryBackoff: true,
      retryDelayMax: 20,
      expireInSeconds: 30,
      // a login code is useless after 5 minutes: never keep these jobs around
      retentionSeconds: 300,
      deleteAfterSeconds: 60,
    });
    await this.boss.createQueue(ORDER_UPDATE_QUEUE, {
      // an update can wait: retry for about an hour if SMS or email is down
      retryLimit: 6,
      retryDelay: 30,
      retryBackoff: true,
      retryDelayMax: 900,
      expireInSeconds: 60,
      retentionSeconds: 86_400,
      deleteAfterSeconds: 3_600,
    });
    // nightly clean-up (scheduled by RetentionService); one run at a time, may take a while
    await this.boss.createQueue(RETENTION_QUEUE, {
      policy: 'singleton',
      retryLimit: 2,
      retryDelay: 600,
      expireInSeconds: 1_800,
      retentionSeconds: 7 * 86_400,
      deleteAfterSeconds: 7 * 86_400,
    });
    // health watch every 15 minutes (MonitoringService); a missed run is simply skipped
    await this.boss.createQueue(WATCH_QUEUE, { policy: 'singleton', retryLimit: 0, expireInSeconds: 300, retentionSeconds: 86_400, deleteAfterSeconds: 86_400 });
    // daily payment check against Razorpay (scheduled by ReconciliationService); one at a time
    await this.boss.createQueue(RECONCILE_QUEUE, {
      policy: 'singleton',
      retryLimit: 3,
      retryDelay: 900,
      expireInSeconds: 1_800,
      retentionSeconds: 7 * 86_400,
      deleteAfterSeconds: 7 * 86_400,
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.boss?.stop({ graceful: true, timeout: 10_000 });
  }
}
