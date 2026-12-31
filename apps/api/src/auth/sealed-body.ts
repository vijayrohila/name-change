import { SEALED_PATHS, type SealKey } from '@naamsaathi/shared';
import type { FastifyInstance } from 'fastify';
import { constants, createDecipheriv, generateKeyPairSync, privateDecrypt, randomUUID } from 'node:crypto';

/** How old a sealed body may be. */
const MAX_AGE_MS = 2 * 60_000;
const TAG_BYTES = 16;

/**
 * Opens what packages/shared/src/sealed.ts seals. The key pair is made at start-up and lives only in
 * memory (one API process): a restart makes a new one, and there is nothing to store or leak.
 */
const pair = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'der' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const keyId = randomUUID();

export const sealKey = (): SealKey => ({ keyId, publicKey: pair.publicKey.toString('base64'), now: Date.now() });

/** The body inside, or null: wrong key, tampered with, too old, or sealed for another route. */
export function openSealed(sealed: unknown, path: string, now = Date.now()): { body: unknown } | null {
  const s = sealed as Partial<Record<'keyId' | 'key' | 'iv' | 'data', unknown>> | null;
  if (!s || s.keyId !== keyId || typeof s.key !== 'string' || typeof s.iv !== 'string' || typeof s.data !== 'string') return null;
  if (s.key.length > 500 || s.iv.length > 24 || s.data.length > 20_000) return null;
  try {
    const aes = privateDecrypt({ key: pair.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(s.key, 'base64'));
    const all = Buffer.from(s.data, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', aes, Buffer.from(s.iv, 'base64'), { authTagLength: TAG_BYTES });
    decipher.setAuthTag(all.subarray(-TAG_BYTES));
    const { p, t, b } = JSON.parse(Buffer.concat([decipher.update(all.subarray(0, -TAG_BYTES)), decipher.final()]).toString('utf8')) as { p: unknown; t: unknown; b: unknown };
    if (p !== path || typeof t !== 'number' || Math.abs(now - t) > MAX_AGE_MS) return null;
    return { body: b };
  } catch {
    return null;
  }
}

/** Replaces a sealed body with what is inside it, before validation. Plain bodies are refused. */
export function acceptSealedBodies(server: FastifyInstance, opts: { plaintextOk: boolean }): void {
  const sealedRoutes = new Set(SEALED_PATHS.map((p) => `/api${p}`));
  server.addHook('preValidation', async (req, reply) => {
    const route = req.routeOptions.url;
    if (req.method !== 'POST' || !route || !sealedRoutes.has(route)) return;
    const body = req.body as { keyId?: unknown } | null | undefined;
    const sealed = typeof body?.keyId === 'string';
    if (!sealed && opts.plaintextOk) return;
    const opened = sealed ? openSealed(body, route.slice('/api'.length)) : null;
    if (!opened) {
      return reply.code(400).send({ statusCode: 400, code: sealed ? 'ENCRYPTION_INVALID' : 'ENCRYPTION_REQUIRED', message: 'Please reload the page and try again.', requestId: req.id });
    }
    req.body = opened.body;
  });
}
