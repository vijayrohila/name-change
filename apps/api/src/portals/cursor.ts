import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

/** Opaque keyset cursor: the (created_at, id) of the last row on the page. */
const cursorSchema = z.strictObject({ t: z.iso.datetime(), i: z.uuid() });

export const encodeCursor = (createdAt: Date, id: string): string =>
  Buffer.from(JSON.stringify({ t: createdAt.toISOString(), i: id })).toString('base64url');

/**
 * WHERE for "rows after the cursor" in (created_at, id) order. The extra bound on created_at
 * lets PostgreSQL start the index scan at the cursor instead of filtering every newer row
 * (checked with EXPLAIN: constant time at any page depth).
 */
export function afterCursor(after: { createdAt: Date; id: string }, direction: 'desc' | 'asc') {
  return direction === 'desc'
    ? { createdAt: { lte: after.createdAt }, OR: [{ createdAt: { lt: after.createdAt } }, { id: { lt: after.id } }] }
    : { createdAt: { gte: after.createdAt }, OR: [{ createdAt: { gt: after.createdAt } }, { id: { gt: after.id } }] };
}

export function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  try {
    const parsed = cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
    return { createdAt: new Date(parsed.t), id: parsed.i };
  } catch {
    throw new BadRequestException('Invalid cursor');
  }
}
