import type { PrismaService } from '../core/prisma.service.js';

/** A background job reports how it went (read by the health watch). Never throws. */
export async function recordHeartbeat(prisma: PrismaService, key: string, ok: boolean, detail?: string): Promise<void> {
  const now = new Date();
  const d = detail?.replace(/[\r\n]+/g, ' ').slice(0, 300) ?? null;
  try {
    await prisma.db.systemHeartbeat.upsert({
      where: { key },
      create: { key, ...(ok ? { lastOkAt: now } : { lastFailAt: now }), detail: d },
      update: { ...(ok ? { lastOkAt: now } : { lastFailAt: now }), detail: d },
      select: { key: true },
    });
  } catch {
    // monitoring must never break the job it watches
  }
}
