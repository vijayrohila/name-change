import type { Prisma, PrismaClient } from '@naamsaathi/db';
import { emailSchema, passwordSchema } from '@naamsaathi/shared';
import { z } from 'zod';
import { hashPassword } from '../auth/password.js';
import { uuidv7 } from '../core/ids.js';
import { AAD, AAD_ROW, type CryptoService } from '../core/crypto.service.js';

export const newStaffSchema = z.strictObject({
  role: z.enum(['ADMIN', 'LAWYER']),
  email: emailSchema,
  name: z.string().trim().min(2).max(100),
  password: passwordSchema,
});
export type NewStaff = z.input<typeof newStaffSchema>;

export class StaffAccountExistsError extends Error {
  constructor() {
    super('An account with this email already exists');
    this.name = 'StaffAccountExistsError';
  }
}

/**
 * Creates an admin or lawyer login: email and name encrypted, email blind-indexed, password
 * hashed with Argon2id, plus an audit row. Used by the create-admin CLI now and by the admin
 * panel ("Add lawyer") later.
 */
export async function createStaffAccount(
  db: PrismaClient,
  crypto: CryptoService,
  input: NewStaff,
  actor: { id: string | null; via: 'cli' | 'admin-panel' },
  /** extra rows written in the same transaction (e.g. the lawyer profile) */
  extra?: (tx: Prisma.TransactionClient, userId: string) => Promise<void>,
): Promise<{ id: string }> {
  const s = newStaffSchema.parse(input);
  const emailBidx = crypto.blindIndex('email', s.email);
  const exists = await db.user.findUnique({ where: { emailBidx }, select: { id: true } });
  if (exists) throw new StaffAccountExistsError();

  const passwordHash = await hashPassword(s.password);
  return db.$transaction(async (tx) => {
    const id = uuidv7();
    const user = await tx.user.create({
      data: {
        id,
        role: s.role,
        emailEnc: crypto.encryptString(s.email, AAD_ROW.userEmail(id)),
        emailBidx,
        nameEnc: crypto.encryptString(s.name, AAD_ROW.userName(id)),
        passwordHash,
        // a password someone else chose (admin panel) must be replaced at the first login
        passwordChangeRequired: actor.via === 'admin-panel',
      },
      select: { id: true },
    });
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        actorRole: actor.id ? 'ADMIN' : null,
        action: s.role === 'ADMIN' ? 'ADMIN_CREATED' : 'LAWYER_CREATED',
        entity: 'user',
        entityId: user.id,
        metadata: { via: actor.via },
      },
      select: { id: true },
    });
    if (extra) await extra(tx, user.id);
    return user;
  });
}
