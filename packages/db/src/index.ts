import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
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
  const pool = new pg.Pool({
    connectionString,
    // pool size sized for one small server; raise when the API scales out (PgBouncer then)
    max: Number(process.env.DB_POOL_MAX ?? 10),
    // fail fast instead of piling up requests when the pool is exhausted
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    // stop runaway queries (see docs/STANDARDS.md section 4)
    statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS ?? 5_000),
    // Every session in UTC. The driver adapter sends and reads timestamps without a zone offset,
    // so a session in any other zone would store Prisma's times shifted and read times written by
    // the database itself (now(), column defaults, the backup script) shifted the other way.
    options: '-c TimeZone=UTC',
    // Also set it on each new connection, for servers that ignore startup options. The pool waits
    // for this before handing the connection out, so it never runs alongside the first real query
    // (a `connect` event handler would: pg warns about that and pg@9 drops support for it).
    onConnect: async (client) => {
      await client.query("SET TIME ZONE 'UTC'");
    },
  });
  // A dropped idle connection (database restart, network blip) must not crash the process: the
  // pool replaces it on the next query.
  pool.on('error', () => undefined);
  const adapter = new PrismaPg(pool);
  const client = new PrismaClient({ adapter });
  // We own the pool, so closing the client also closes it.
  const disconnect = client.$disconnect.bind(client);
  Object.defineProperty(client, '$disconnect', {
    value: async () => {
      await disconnect();
      await pool.end().catch(() => undefined);
    },
  });
  return client;
}
