/**
 * Shared end-to-end setup: the real Nest + Fastify app against a real PostgreSQL engine (PGlite
 * over the Postgres wire protocol) with every migration applied. Messages are captured and
 * files go to memory instead of SMS/email/S3.
 */
import { randomUUID } from 'node:crypto';
import { AAD } from '../src/core/crypto.service.js';
import { pickOtpChannel } from '../src/messaging/notification.service.js';
import 'reflect-metadata';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import type { PrismaClient } from '@naamsaathi/db';
import { PRIVACY_NOTICE_VERSION, sealBody, SEALED_PATHS, type SealKey } from '@naamsaathi/shared';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { LightMyRequestResponse } from 'fastify';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { CryptoService } from '../src/core/crypto.service.js';
import { PrismaService } from '../src/core/prisma.service.js';
import { createStaffAccount } from '../src/users/staff-accounts.js';
import { MemoryStorage } from './memory-storage.js';

export type Res = LightMyRequestResponse;
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
type CallOpts = {
  /** the client address the request comes from (Fastify inject); defaults to 127.0.0.1 */
  ip?: string; body?: unknown; cookie?: string; headers?: Record<string, string>; raw?: string };

const migrationsDir = new URL('../../../packages/db/prisma/migrations/', import.meta.url);
const migrations = readdirSync(migrationsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort()
  .map((name) => readFileSync(new URL(`${name}/migration.sql`, migrationsDir), 'utf8'));

export interface Harness {
  app: NestFastifyApplication;
  db: PrismaClient;
  crypto: CryptoService;
  storage: MemoryStorage;
  sent: { channel: string; to: string; code: string }[];
  /** updates that would be sent: [orderId, update, attachment?] for customers, [lawyerId, update] for lawyers */
  updates: [string, string, { kind: string; id: string }?][];
  call(method: Method, url: string, opts?: CallOpts): Promise<Res>;
  close(): Promise<void>;
}

/**
 * Cookies by name, plus `ns_at` / `ns_rt`: the login cookies whichever app they are for.
 * `jar({ ns_at })` sends the token under all three apps' names: a wrong role must be refused by what
 * the token says, not by the name of the cookie it was put in.
 */
export const cookiesOf = (res: Res) => {
  const all = Object.fromEntries(res.cookies.map((c) => [c.name, c]));
  const pick = (end: string) => {
    const of = res.cookies.filter((c) => c.name.endsWith(end));
    return of.find((c) => c.value) ?? of[0];
  };
  const at = pick('_at');
  const rt = pick('_rt');
  return { ...all, ...(at && { ns_at: at }), ...(rt && { ns_rt: rt }) } as Record<string, Res['cookies'][number]>;
};
export const jar = (c: Record<string, { value: string }>) =>
  Object.entries(c)
    .flatMap(([k, v]) => (k === 'ns_at' || k === 'ns_rt' ? ['web', 'admin', 'lawyer'].map((app) => `ns_${app}_${k.slice(3)}=${v.value}`) : [`${k}=${v.value}`]))
    .join('; ');

export async function startHarness(port: number, extraEnv: Record<string, string> = {}): Promise<Harness> {
  const pg = await PGlite.create();
  for (const sql of migrations) await pg.exec(sql.replace('CREATE EXTENSION IF NOT EXISTS pg_stat_statements;', ''));
  const server = new PGLiteSocketServer({ db: pg, port, host: '127.0.0.1' });
  await server.start();

  process.env.DB_POOL_MAX = '1';
  const env = loadEnv({
    NODE_ENV: 'test',
    WEB_URL: 'http://localhost:3000',
    ADMIN_URL: 'http://localhost:3001',
    LAWYER_URL: 'http://localhost:3002',
    DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`,
    DATA_KEY_B64: randomBytes(32).toString('base64'),
    BLIND_INDEX_KEY_B64: randomBytes(32).toString('base64'),
    JWT_ACCESS_SECRET: randomBytes(48).toString('base64'),
    QUEUE_ENABLED: 'false',
    ...extraEnv,
  });
  const sent: Harness['sent'] = [];
  const updates: Harness['updates'] = [];
  const storage = new MemoryStorage();
  const app = await createApp(env, { notifications: { otpChannel: (wanted) => pickOtpChannel({ whatsapp: false, sms: true }, wanted), sendOtp: async (m) => void sent.push(m), orderUpdate: async (id, u, attach) => void updates.push(attach ? [id, u, attach] : [id, u]), accountUpdate: async (id, u, _case, detail) => void updates.push(detail ? [id, u, { kind: 'detail', id: detail }] : [id, u]) }, storage });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  return {
    app,
    // PGlite serves one connection, so tests use the app's own client.
    db: app.get(PrismaService).db,
    crypto: new CryptoService(env),
    storage,
    sent,
    updates,
    call: async (method, url, opts = {}) => {
      // login and signup bodies are sealed, as the apps do it
      const path = url.replace(/^\/api/, '');
      let body = opts.body;
      if (method === 'POST' && body && SEALED_PATHS.includes(path)) {
        body = await sealBody((await app.getHttpAdapter().getInstance().inject({ method: 'GET', url: '/api/auth/key', ...(opts.ip && { remoteAddress: opts.ip }) })).json() as SealKey, path, body);
      }
      return app.getHttpAdapter().getInstance().inject({
        method,
        url,
        ...(opts.ip && { remoteAddress: opts.ip }),
        payload: opts.raw ?? (body as object | undefined),
        headers: {
          ...(opts.body || opts.raw ? { 'content-type': 'application/json' } : {}),
          ...(opts.cookie ? { cookie: opts.cookie } : {}),
          ...opts.headers,
        },
      });
    },
    close: async () => {
      await app.close();
      await server.stop();
      await pg.close();
    },
  };
}

/** Signs a customer up (or in) by mobile OTP and returns the access-cookie header. */
export async function customerLogin(h: Harness, mobile: string): Promise<string> {
  await h.db.otpChallenge.deleteMany({}); // skip the resend cooldown, as if time had passed
  const otp = await h.call('POST', '/api/auth/customer/otp', { body: { mobile } });
  if (otp.statusCode !== 200) throw new Error(`otp ${otp.statusCode}`);
  const code = h.sent.at(-1)!.code;
  const res = await h.call('POST', '/api/auth/customer/verify', {
    body: { challengeId: otp.json().challengeId, mobile, code, consent: { processing: true, noticeVersion: PRIVACY_NOTICE_VERSION } },
  });
  if (res.statusCode !== 200) throw new Error(`verify ${res.statusCode}`);
  return jar({ ns_at: cookiesOf(res).ns_at! });
}

/** Creates an admin and logs in (password + email OTP); returns the access-cookie header. */
export async function adminLogin(h: Harness, email = 'ops@naamsaathi.com'): Promise<{ cookie: string; id: string }> {
  const password = 'correct horse battery staple';
  const { id } = await createStaffAccount(h.db, h.crypto, { role: 'ADMIN', email, name: 'Ops Admin', password }, { id: null, via: 'cli' });
  const login = await h.call('POST', '/api/auth/staff/login', { body: { email, password } });
  const verify = await h.call('POST', '/api/auth/staff/verify', { body: { challengeId: login.json().challengeId, code: h.sent.at(-1)!.code } });
  if (verify.statusCode !== 200) throw new Error(`staff verify ${verify.statusCode}`);
  return { cookie: jar({ ns_at: cookiesOf(verify).ns_at! }), id };
}

/** Logs a staff member in (password + email OTP); returns both cookies. */
export async function staffLogin(h: Harness, email: string, password: string, ip?: string): Promise<{ cookie: string; refresh: string; status: number }> {
  // Tests log the same person in several times within seconds: skip the 30-second resend
  // cooldown (and the 3-per-10-minutes cap) by forgetting earlier codes, as if time had passed.
  await h.db.otpChallenge.deleteMany({});
  const login = await h.call('POST', '/api/auth/staff/login', { body: { email, password }, ip });
  if (login.statusCode !== 200) return { cookie: '', refresh: '', status: login.statusCode };
  const verify = await h.call('POST', '/api/auth/staff/verify', { body: { challengeId: login.json().challengeId, code: h.sent.at(-1)!.code }, ip });
  const c = cookiesOf(verify);
  return { cookie: jar({ ns_at: c.ns_at! }), refresh: jar({ ns_rt: c.ns_rt! }), status: verify.statusCode };
}

/** A lawyer who can log in; `give(orderId)` puts an order in their hands, already accepted. */
export async function caseLawyer(h: Harness, adminId: string, email = 'case.lawyer@law.example') {
  const password = 'case lawyer secret 1';
  const { id } = await createStaffAccount(h.db, h.crypto, { role: 'LAWYER', email, name: 'Case Lawyer', password }, { id: null, via: 'cli' });
  await h.db.lawyerProfile.create({ data: { userId: id, city: 'Delhi', barCouncilNo: `D/${id.slice(-6)}/2012`, workTypes: ['DRAFT'], payoutPerTaskPaise: 30_000, verifiedById: adminId } });
  const { cookie } = await staffLogin(h, email, password);
  const give = async (orderId: string) =>
    (await h.db.lawyerTask.create({ data: { orderId, lawyerId: id, workType: 'CASE', status: 'ACCEPTED', acceptedAt: new Date(), briefEnc: h.crypto.encryptString('', AAD.taskBrief), dueAt: new Date(Date.now() + 86_400_000), payoutPaise: 30_000, assignedById: adminId }, select: { id: true } })).id;
  return { id, cookie, give };
}

/** A finished paper already uploaded for the customer (the upload itself is tested in lawyers.e2e-spec). */
export async function finishedFile(h: Harness, orderId: string, kind: string) {
  const s3Key = `tasks/${orderId}/${randomUUID()}`;
  await h.storage.put(s3Key, Buffer.from('%PDF-1.7 finished'));
  await h.db.orderFile.create({ data: { orderId, kind, s3Key, mimeType: 'application/pdf', sizeBytes: 17, sha256: new Uint8Array(32), uploadedById: randomUUID() }, select: { id: true } });
}
