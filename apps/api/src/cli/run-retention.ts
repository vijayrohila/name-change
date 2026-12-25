/**
 * Runs the retention clean-up once (the API also runs it every night at 02:30 India time).
 *
 *   npm run retention:run -w @naamsaathi/api
 *
 * Only the database and file storage are opened: no HTTP server, no queue workers.
 */
import 'reflect-metadata';
import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../config/env.js';
import { PrismaService } from '../core/prisma.service.js';
import type { QueueService } from '../messaging/queue.service.js';
import { RetentionService } from '../privacy/retention.service.js';
import { S3Storage } from '../storage/s3.storage.js';

config({ path: fileURLToPath(new URL('../../../../.env', import.meta.url)), quiet: true });

const env = loadEnv();
const prisma = new PrismaService(env);
const noQueue = { enabled: false } as QueueService;
try {
  const result = await new RetentionService(prisma, S3Storage.fromEnv(env), noQueue).run();
  console.log(JSON.stringify(result));
} catch (e) {
  console.error(e instanceof Error ? `${e.name}: retention failed` : 'Retention failed');
  process.exitCode = 1;
} finally {
  await prisma.db.$disconnect();
}
