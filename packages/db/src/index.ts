import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

export * from './generated/prisma/client.js';

/**
 * Creates the one Prisma client the API uses (Prisma 7 + pg driver adapter).
 * Create it once per process and reuse it; never per request.
 */
export function createPrismaClient(
  connectionString: string | undefined = process.env.DATABASE_URL,
): PrismaClient {
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }
  const adapter = new PrismaPg({
    connectionString,
    // pool size sized for one small server; raise when the API scales out (PgBouncer then)
    max: Number(process.env.DB_POOL_MAX ?? 10),
    // fail fast instead of piling up requests when the pool is exhausted
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    // stop runaway queries (see docs/STANDARDS.md section 4)
    statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS ?? 5_000),
  });
  return new PrismaClient({ adapter });
}
