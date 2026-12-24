import { randomBytes } from 'node:crypto';
import { mobileSchema } from '@naamsaathi/shared';
import { envSchema, type Env } from '../config/env.js';
import { AAD, CryptoService } from './crypto.service.js';

const key = () => randomBytes(32).toString('base64');

function makeEnv(overrides: Partial<Record<keyof Env, string>> = {}): Env {
  return envSchema.parse({
    NODE_ENV: 'test',
    WEB_URL: 'http://localhost:3000',
    ADMIN_URL: 'http://localhost:3001',
    LAWYER_URL: 'http://localhost:3002',
    DATABASE_URL: 'postgresql://x',
    DATA_KEY_B64: key(),
    BLIND_INDEX_KEY_B64: key(),
    JWT_ACCESS_SECRET: 'x'.repeat(40),
    ...overrides,
  });
}

describe('CryptoService', () => {
  const crypto = new CryptoService(makeEnv());

  it('round-trips text, including Hindi', () => {
    const blob = crypto.encryptString('प्रिया शर्मा / Priya Sharma', AAD.userName);
    expect(crypto.decryptString(blob, AAD.userName)).toBe('प्रिया शर्मा / Priya Sharma');
  });

  it('never stores the plaintext and uses a fresh IV every time', () => {
    const a = crypto.encryptString('+919876543210', AAD.userMobile);
    const b = crypto.encryptString('+919876543210', AAD.userMobile);
    expect(Buffer.from(a).includes(Buffer.from('9876543210'))).toBe(false);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
  });

  it('refuses a value moved to another column (AAD binding)', () => {
    const blob = crypto.encryptString('+919876543210', AAD.userMobile);
    expect(() => crypto.decryptString(blob, AAD.userEmail)).toThrow();
  });

  it('detects tampering', () => {
    const blob = crypto.encryptString('secret', AAD.userName);
    blob[blob.length - 1]! ^= 0x01;
    expect(() => crypto.decryptString(blob, AAD.userName)).toThrow();
  });

  it('round-trips JSON (order form answers)', () => {
    const form = { old: 'Priya Kumari', new: 'Priya Sharma', state: 'DL' };
    expect(crypto.decryptJson(crypto.encryptJson(form, AAD.orderForm), AAD.orderForm)).toEqual(form);
  });

  it('still decrypts old rows after a key rotation, and flags them as stale', () => {
    const k1 = key();
    const bidx = key();
    const v1 = new CryptoService(makeEnv({ DATA_KEY_B64: k1, DATA_KEY_VERSION: '1', BLIND_INDEX_KEY_B64: bidx }));
    const old = v1.encryptString('hello', AAD.userName);
    const v2 = new CryptoService(makeEnv({ DATA_KEY_B64: key(), DATA_KEY_VERSION: '2', OLD_DATA_KEYS: `1:${k1}`, BLIND_INDEX_KEY_B64: bidx }));
    expect(v2.decryptString(old, AAD.userName)).toBe('hello');
    expect(v2.isStale(old)).toBe(true);
    expect(v2.isStale(v2.encryptString('x', AAD.userName))).toBe(false);
  });

  it('gives the same blind index for every way of writing the same mobile', () => {
    const forms = ['9876543210', '+91 98765 43210', '09876543210', '91-98765-43210'];
    const indexes = forms.map((m) => Buffer.from(crypto.blindIndex('mobile', mobileSchema.parse(m))).toString('hex'));
    expect(new Set(indexes).size).toBe(1);
    expect(indexes[0]).toHaveLength(64);
  });

  it('keeps blind indexes of different kinds apart, and differs per key', () => {
    expect(Buffer.from(crypto.blindIndex('mobile', 'a')).equals(Buffer.from(crypto.blindIndex('email', 'a')))).toBe(false);
    const other = new CryptoService(makeEnv());
    expect(Buffer.from(crypto.blindIndex('mobile', 'a')).equals(Buffer.from(other.blindIndex('mobile', 'a')))).toBe(false);
  });

  it('makes 6-digit OTPs and binds their hash to the recipient', () => {
    const code = crypto.newOtp();
    expect(code).toMatch(/^\d{6}$/);
    const a = crypto.blindIndex('mobile', '+919876543210');
    const b = crypto.blindIndex('mobile', '+919876543211');
    expect(crypto.equal(crypto.hashOtp(a, code), crypto.hashOtp(a, code))).toBe(true);
    expect(crypto.equal(crypto.hashOtp(a, code), crypto.hashOtp(b, code))).toBe(false);
  });
});

describe('env validation', () => {
  it('refuses OTP echo in production and identical keys', () => {
    const k = key();
    expect(() => makeEnv({ NODE_ENV: 'production', OTP_DEV_ECHO: 'true' })).toThrow();
    expect(() => makeEnv({ DATA_KEY_B64: k, BLIND_INDEX_KEY_B64: k })).toThrow();
    expect(() => makeEnv({ DATA_KEY_B64: 'short' })).toThrow();
  });
});
