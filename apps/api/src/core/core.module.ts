import { DynamicModule, Global, Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { CryptoService } from './crypto.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { QueueService } from '../messaging/queue.service.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { S3Storage } from '../storage/s3.storage.js';
import { PrismaService } from './prisma.service.js';

export interface CoreOverrides {
  /** Tests replace the real sender to read the OTP codes and order updates. */
  notifications?: Pick<NotificationService, 'otpChannel' | 'sendOtp' | 'orderUpdate' | 'accountUpdate'>;
  /** Tests use in-memory storage instead of S3. */
  storage?: ObjectStorage;
}

/** Services every feature needs: config, database, encryption, queue, notifications, file storage. */
@Global()
@Module({})
export class CoreModule {
  static forRoot(env: Env, overrides: CoreOverrides = {}): DynamicModule {
    return {
      module: CoreModule,
      providers: [
        { provide: ENV, useValue: env },
        PrismaService,
        CryptoService,
        QueueService,
        overrides.notifications
          ? { provide: NotificationService, useValue: overrides.notifications }
          : NotificationService,
        { provide: ObjectStorage, useValue: overrides.storage ?? S3Storage.fromEnv(env) },
      ],
      exports: [ENV, PrismaService, CryptoService, QueueService, NotificationService, ObjectStorage],
    };
  }
}
