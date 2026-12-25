import { Inject, Injectable } from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { ENV, type Env } from '../config/env.js';

const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = 1 + IV_LEN + TAG_LEN;

/**
 * "Additional authenticated data": binds a ciphertext to the column it belongs to, so a value
 * copied into another column (or another table) fails to decrypt.
 */
export const AAD = {
  userName: 'users.name',
  userMobile: 'users.mobile',
  userEmail: 'users.email',
  sessionIp: 'sessions.ip',
  sessionUserAgent: 'sessions.user_agent',
  consentIp: 'consents.ip',
  consentUserAgent: 'consents.user_agent',
  orderForm: 'orders.form_data',
  orderAddress: 'orders.delivery_address',
  queuePayload: 'queue.payload',
  documentName: 'documents.original_name',
  documentRejectReason: 'documents.reject_reason',
  refundReason: 'refunds.reason',
  draftBody: 'drafts.body',
  draftChangeRequest: 'drafts.change_request',
  taskBrief: 'lawyer_tasks.brief',
  lawyerBank: 'lawyer_profiles.bank_details',
  invoiceSnapshot: 'invoices.snapshot',
  creditNoteSnapshot: 'credit_notes.snapshot',
  dataRequestDetails: 'data_requests.details',
  dataRequestResponse: 'data_requests.response',
  /** short-lived token that ties an S3 upload to one order and checklist item */
  uploadToken: 'upload.token',
} as const;
export type Aad = (typeof AAD)[keyof typeof AAD];

export type BlindIndexKind = 'mobile' | 'email' | 'ip';

/** Prisma `Bytes` columns take a plain Uint8Array backed by its own ArrayBuffer. */
export const toBytes = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b);

/**
 * Field-level encryption (docs/STANDARDS.md 1.1).
 *
 * Ciphertext layout: [key version: 1 byte][IV: 12][GCM tag: 16][ciphertext].
 * The version byte lets old rows decrypt after a key rotation.
 */
@Injectable()
export class CryptoService {
  private readonly keys = new Map<number, Buffer>();
  private readonly currentVersion: number;
  private readonly bidxKey: Buffer;
  private readonly otpKey: Buffer;

  constructor(@Inject(ENV) env: Env) {
    this.currentVersion = env.DATA_KEY_VERSION;
    this.keys.set(env.DATA_KEY_VERSION, Buffer.from(env.DATA_KEY_B64, 'base64'));
    for (const part of env.OLD_DATA_KEYS.split(',').map((s) => s.trim()).filter(Boolean)) {
      const [v, k] = part.split(':');
      const version = Number(v);
      const key = Buffer.from(k ?? '', 'base64');
      if (!Number.isInteger(version) || key.length !== 32) throw new Error('OLD_DATA_KEYS is malformed');
      if (!this.keys.has(version)) this.keys.set(version, key);
    }
    // Separate sub-keys from one secret, so the blind index key and the OTP key never coincide.
    const root = Buffer.from(env.BLIND_INDEX_KEY_B64, 'base64');
    this.bidxKey = Buffer.from(hkdfSync('sha256', root, Buffer.alloc(0), 'naamsaathi:blind-index:v1', 32));
    this.otpKey = Buffer.from(hkdfSync('sha256', root, Buffer.alloc(0), 'naamsaathi:otp:v1', 32));
  }

  // ───────────── encryption ─────────────

  encrypt(plain: string | Uint8Array, aad: Aad): Uint8Array<ArrayBuffer> {
    const key = this.keys.get(this.currentVersion)!;
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const data = typeof plain === 'string' ? Buffer.from(plain, 'utf8') : plain;
    const ct = Buffer.concat([cipher.update(data), cipher.final()]);
    return toBytes(Buffer.concat([Buffer.from([this.currentVersion]), iv, cipher.getAuthTag(), ct]));
  }

  decrypt(blob: Uint8Array, aad: Aad): Buffer {
    const b = Buffer.from(blob);
    if (b.length < HEADER_LEN) throw new Error('Ciphertext is too short');
    const key = this.keys.get(b[0]!);
    if (!key) throw new Error('Ciphertext uses an unknown key version');
    const decipher = createDecipheriv('aes-256-gcm', key, b.subarray(1, 1 + IV_LEN));
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(b.subarray(1 + IV_LEN, HEADER_LEN));
    return Buffer.concat([decipher.update(b.subarray(HEADER_LEN)), decipher.final()]);
  }

  encryptString(value: string, aad: Aad): Uint8Array<ArrayBuffer> {
    return this.encrypt(value, aad);
  }

  decryptString(blob: Uint8Array, aad: Aad): string {
    return this.decrypt(blob, aad).toString('utf8');
  }

  decryptOptional(blob: Uint8Array | null | undefined, aad: Aad): string | null {
    return blob ? this.decryptString(blob, aad) : null;
  }

  encryptJson(value: unknown, aad: Aad): Uint8Array<ArrayBuffer> {
    return this.encrypt(JSON.stringify(value), aad);
  }

  decryptJson<T>(blob: Uint8Array, aad: Aad): T {
    return JSON.parse(this.decryptString(blob, aad)) as T;
  }

  /** True when a value was written with an older key and should be re-encrypted. */
  isStale(blob: Uint8Array): boolean {
    return blob[0] !== this.currentVersion;
  }

  // ───────────── blind index and hashing ─────────────

  /** HMAC-SHA256 of an already-normalised value, for exact-match lookups without decrypting. */
  blindIndex(kind: BlindIndexKind, normalised: string): Uint8Array<ArrayBuffer> {
    return toBytes(createHmac('sha256', this.bidxKey).update(kind).update('\0').update(normalised).digest());
  }

  /** OTP codes are stored as HMACs bound to who they were sent to. */
  hashOtp(targetBidx: Uint8Array, code: string): Uint8Array<ArrayBuffer> {
    return toBytes(createHmac('sha256', this.otpKey).update(targetBidx).update('\0').update(code).digest());
  }

  /** Refresh tokens are 256-bit random values, so a plain SHA-256 is enough to store them. */
  hashToken(token: string): Uint8Array<ArrayBuffer> {
    return toBytes(createHash('sha256').update(token).digest());
  }

  newToken(bytes = 32): string {
    return randomBytes(bytes).toString('base64url');
  }

  newOtp(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  /** Constant-time comparison of two byte strings. */
  equal(a: Uint8Array, b: Uint8Array): boolean {
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
