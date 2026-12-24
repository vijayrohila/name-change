import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';

/** Argon2id with OWASP-recommended settings (19 MiB memory, 2 passes). */
const OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (password: string): Promise<string> => argon2.hash(password, OPTIONS);

let dummyHash: Promise<string> | undefined;

/**
 * Verifies a password. When the account does not exist, it still runs a full Argon2 check
 * against a dummy hash, so response time does not reveal which emails are registered.
 */
export async function verifyPassword(hash: string | null | undefined, password: string): Promise<boolean> {
  dummyHash ??= argon2.hash(randomBytes(32).toString('hex'), OPTIONS);
  const target = hash ?? (await dummyHash);
  try {
    return (await argon2.verify(target, password)) && Boolean(hash);
  } catch {
    return false;
  }
}
