/**
 * End-to-end: login for customers (mobile OTP) and staff (password + email OTP), sessions,
 * and role separation. Setup lives in ./harness.ts.
 */
import { ENV } from '../src/config/env.js';
import type { PrismaClient } from '@naamsaathi/db';
import { PRIVACY_NOTICE_VERSION, sealBody, type SealKey } from '@naamsaathi/shared';
import { AAD, AAD_ROW, type CryptoService } from '../src/core/crypto.service.js';
import { createStaffAccount, StaffAccountExistsError } from '../src/users/staff-accounts.js';
import { cookiesOf, jar, startHarness, type Harness } from './harness.js';

let h: Harness;
let db: PrismaClient;
let crypto: CryptoService;
const sent = () => h.sent;
const lastCode = () => h.sent.at(-1)!.code;
const call: Harness['call'] = (...a) => h.call(...a);

beforeAll(async () => {
  h = await startHarness(54_329);
  db = h.db;
  crypto = h.crypto;
});

afterAll(async () => {
  await h?.close();
});

describe('basics', () => {
  it('health check works without login', async () => {
    const res = await call('GET', '/api/health');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('sends security headers', async () => {
    const res = await call('GET', '/api/health');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('refuses private routes without login', async () => {
    expect((await call('GET', '/api/customer/me')).statusCode).toBe(401);
    expect((await call('GET', '/api/admin/me')).statusCode).toBe(401);
  });

  it('rejects unknown fields and bad mobiles', async () => {
    expect((await call('POST', '/api/auth/customer/otp', { body: { mobile: '9876543210', isAdmin: true } })).statusCode).toBe(400);
    expect((await call('POST', '/api/auth/customer/otp', { body: { mobile: '12345' } })).statusCode).toBe(400);
  });
});

describe('customer sign-up and login (mobile OTP)', () => {
  let session: Record<string, { value: string; httpOnly?: boolean; sameSite?: string; path?: string; domain?: string; expires?: Date | string }> = {};
  let challengeId = '';

  it('sends a code', async () => {
    const res = await call('POST', '/api/auth/customer/otp', { body: { mobile: '+91 98765 43210' } });
    expect(res.statusCode).toBe(200);
    challengeId = res.json().challengeId;
    expect(lastCode()).toMatch(/^\d{6}$/);
    expect(sent().at(-1)!.to).toBe('+919876543210');
  });

  it('enforces the 30-second resend cooldown', async () => {
    expect((await call('POST', '/api/auth/customer/otp', { body: { mobile: '9876543210' } })).statusCode).toBe(429);
  });

  it('rejects a wrong code', async () => {
    const wrong = lastCode() === '000000' ? '111111' : '000000';
    const res = await call('POST', '/api/auth/customer/verify', { body: { challengeId, mobile: '9876543210', code: wrong } });
    expect(res.statusCode).toBe(400);
  });

  it('asks for consent for a new account without using up the code', async () => {
    const res = await call('POST', '/api/auth/customer/verify', { body: { challengeId, mobile: '9876543210', code: lastCode() } });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('CONSENT_REQUIRED');
  });

  it('creates the account with consent and sets secure cookies', async () => {
    const res = await call('POST', '/api/auth/customer/verify', {
      body: { challengeId, mobile: '9876543210', code: lastCode(), consent: { processing: true, marketing: false, language: 'HI', noticeVersion: PRIVACY_NOTICE_VERSION } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ user: { role: 'CUSTOMER' }, isNewAccount: true });
    session = cookiesOf(res);
    expect(session.ns_at?.httpOnly).toBe(true);
    expect(session.ns_at?.sameSite).toBe('Strict');
    expect(session.ns_rt?.path).toBe('/api/auth');
    // the website's hint: readable by the page, "1" only (no token, no personal data), lives as long as the session
    expect(session.ns_web_in).toMatchObject({ value: '1', path: '/', sameSite: 'Lax' });
    expect(session.ns_web_in?.httpOnly).toBeFalsy();
    expect(session.ns_web_in?.domain).toBeUndefined(); // WEB_URL is localhost here: host-only
    expect(Math.abs(new Date(session.ns_web_in!.expires!).getTime() - new Date(session.ns_rt!.expires!).getTime())).toBeLessThan(2_000);
  });

  it('does not accept the same code twice', async () => {
    const res = await call('POST', '/api/auth/customer/verify', { body: { challengeId, mobile: '9876543210', code: lastCode() } });
    expect(res.statusCode).toBe(400);
  });

  it('stores the mobile encrypted, with a blind index and one consent row', async () => {
    const user = await db.user.findFirstOrThrow({ where: { role: 'CUSTOMER' }, select: { id: true, mobileEnc: true, mobileBidx: true } });
    expect(Buffer.from(user.mobileEnc!).includes(Buffer.from('9876543210'))).toBe(false);
    expect(crypto.decryptString(user.mobileEnc!, AAD_ROW.userMobile(user.id))).toBe('+919876543210');
    expect(user.mobileBidx).toHaveLength(32);
    const consents = await db.consent.findMany({ where: { userId: user.id }, select: { purpose: true, language: true } });
    expect(consents).toEqual([{ purpose: 'PROCESSING', language: 'HI' }]);
    const otp = await db.otpChallenge.findFirstOrThrow({ select: { codeHash: true } });
    expect(Buffer.from(otp.codeHash).includes(Buffer.from(lastCode()))).toBe(false);
  });

  it('returns the decrypted profile to its owner', async () => {
    const res = await call('GET', '/api/customer/me', { cookie: jar({ ns_at: session.ns_at! }) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ mobile: '+919876543210', language: 'HI' });
  });

  it('saves the name at once; a new email is used only after its code', async () => {
    const cookie = jar({ ns_at: session.ns_at! });
    const res = await h.call('PATCH', '/api/customer/me', { cookie, body: { name: ' Priya Sharma ', email: 'Priya@Example.com' } });
    expect(res.json()).toMatchObject({ name: 'Priya Sharma', email: null, pendingEmail: 'priya@example.com', mobile: '+919876543210' });
    const { challengeId } = res.json().emailVerification;
    expect(h.sent.at(-1)).toMatchObject({ channel: 'EMAIL', to: 'priya@example.com' });
    const row = await db.user.findFirstOrThrow({ where: { role: 'CUSTOMER' }, select: { nameEnc: true, emailEnc: true, pendingEmailEnc: true } });
    expect(Buffer.from(row.nameEnc!).includes(Buffer.from('Priya'))).toBe(false);
    expect(row.emailEnc).toBeNull(); // nothing goes to an unconfirmed address

    const wrong = lastCode() === '000000' ? '111111' : '000000';
    expect((await h.call('POST', '/api/customer/me/email/verify', { cookie, body: { challengeId, code: wrong } })).statusCode).toBe(400);
    const ok = await h.call('POST', '/api/customer/me/email/verify', { cookie, body: { challengeId, code: lastCode() } });
    expect(ok.json()).toMatchObject({ email: 'priya@example.com', pendingEmail: null });
    expect((await h.call('POST', '/api/customer/me/email/verify', { cookie, body: { challengeId, code: lastCode() } })).json().code).toBe('NO_PENDING_EMAIL');
    // the confirmed address again: no code, nothing changes
    expect((await h.call('PATCH', '/api/customer/me', { cookie, body: { email: 'priya@example.com' } })).json().emailVerification).toBeUndefined();

    expect((await h.call('PATCH', '/api/customer/me', { cookie, body: { mobile: '9000000000' } })).statusCode).toBe(400);
    expect((await h.call('PATCH', '/api/customer/me', { cookie, body: {} })).statusCode).toBe(400);
  });

  it("a code sent to one new address cannot confirm a different one", async () => {
    const cookie = jar({ ns_at: session.ns_at! });
    await db.otpChallenge.deleteMany({});
    const first = (await h.call('PATCH', '/api/customer/me', { cookie, body: { email: 'mine@example.com' } })).json();
    const firstCode = lastCode();
    await db.otpChallenge.updateMany({ data: { createdAt: new Date(Date.now() - 60_000) } }); // past the resend wait
    await h.call('PATCH', '/api/customer/me', { cookie, body: { email: 'someone-else@example.com' } });
    // the first address's code no longer matches the pending (second) address
    expect((await h.call('POST', '/api/customer/me/email/verify', { cookie, body: { challengeId: first.emailVerification.challengeId, code: firstCode } })).statusCode).toBe(400);
    expect((await h.call('GET', '/api/customer/me', { cookie })).json()).toMatchObject({ email: 'priya@example.com', pendingEmail: 'someone-else@example.com' });
  });

  it('keeps customers out of the admin and lawyer panels', async () => {
    expect((await call('GET', '/api/admin/me', { cookie: jar({ ns_at: session.ns_at! }) })).statusCode).toBe(403);
    expect((await call('GET', '/api/lawyer/me', { cookie: jar({ ns_at: session.ns_at! }) })).statusCode).toBe(403);
  });

  it('lists only my orders, newest first, with keyset pages', async () => {
    const me = await db.user.findFirstOrThrow({ where: { role: 'CUSTOMER' }, select: { id: true } });
    const someoneElse = await db.user.create({
      data: { role: 'CUSTOMER', mobileBidx: crypto.blindIndex('mobile', '+919000000000') },
      select: { id: true },
    });
    await db.service.create({
      data: { id: 'gazette', group: 'NAME_CHANGE', nameEn: 'Gazette name change', nameHi: 'गजट नाम बदलाव', descriptionEn: '-', descriptionHi: '-', basePricePaise: 399_900, formSchema: [], stages: [], documents: [] },
    });
    const order = (customerId: string, minutesAgo: number) => ({
      customerId, serviceId: 'gazette', stageKey: 'paid', stateCode: 'DL',
      formDataEnc: crypto.encryptJson({ old: 'A', new: 'B' }, AAD.orderForm),
      totalPaise: 825_882, gstPaise: 125_982, createdAt: new Date(Date.now() - minutesAgo * 60_000),
    });
    await db.order.createMany({ data: [order(me.id, 3), order(me.id, 2), order(me.id, 1), order(someoneElse.id, 0)] });

    const page1 = await call('GET', '/api/customer/orders?limit=2', { cookie: jar({ ns_at: session.ns_at! }) });
    expect(page1.statusCode).toBe(200);
    const p1 = page1.json();
    expect(p1.items).toHaveLength(2);
    expect(p1.items[0].caseNo).toBe('NS-1003');
    expect(p1.nextCursor).toBeTruthy();

    const page2 = await call('GET', `/api/customer/orders?limit=2&cursor=${p1.nextCursor}`, { cookie: jar({ ns_at: session.ns_at! }) });
    const p2 = page2.json();
    expect(p2.items.map((o: { caseNo: string }) => o.caseNo)).toEqual(['NS-1001']);
    expect(p2.nextCursor).toBeNull();
    expect((await call('GET', '/api/customer/orders?cursor=bad', { cookie: jar({ ns_at: session.ns_at! }) })).statusCode).toBe(400);
  });

  it('rotates the refresh token and ends every session when an old one is reused', async () => {
    const first = await call('POST', '/api/auth/refresh', { cookie: jar({ ns_rt: session.ns_rt! }) });
    expect(first.statusCode).toBe(200);
    const rotated = cookiesOf(first);
    expect(rotated.ns_rt!.value).not.toBe(session.ns_rt!.value);
    expect(rotated.ns_web_in?.value).toBe('1'); // the hint moves on with the session

    // a second tab refreshing with the same token a moment later: refused, but nobody is logged out
    expect((await call('POST', '/api/auth/refresh', { cookie: jar({ ns_rt: session.ns_rt! }) })).statusCode).toBe(401);
    const stillOk = await call('POST', '/api/auth/refresh', { cookie: jar({ ns_rt: rotated.ns_rt! }) });
    expect(stillOk.statusCode).toBe(200);
    const latest = cookiesOf(stillOk);

    // the old token used again later (10 s on): treated as stolen, every session ends
    await h.db.session.updateMany({ where: { revokedAt: { not: null } }, data: { revokedAt: new Date(Date.now() - 60_000) } });
    expect((await call('POST', '/api/auth/refresh', { cookie: jar({ ns_rt: session.ns_rt! }) })).statusCode).toBe(401);
    const dead = await call('POST', '/api/auth/refresh', { cookie: jar({ ns_rt: latest.ns_rt! }) });
    expect(dead.statusCode).toBe(401);
    // a refused refresh clears the hint too, so the website stops asking
    expect(cookiesOf(dead).ns_web_in?.value).toBe('');
  });

  it('logout clears the session cookies and the website hint', async () => {
    const out = await call('POST', '/api/auth/logout', {});
    expect(out.statusCode).toBe(200);
    const c = cookiesOf(out);
    expect([c.ns_at?.value, c.ns_rt?.value, c.ns_web_in?.value]).toEqual(['', '', '']);
  });
});

describe('admin and lawyer login (password + OTP)', () => {
  const adminEmail = 'admin@naamsaathi.com';
  const lawyerEmail = 'rakesh@law.example';
  const password = 'correct horse battery staple';

  beforeAll(async () => {
    const admin = await createStaffAccount(db, crypto, { role: 'ADMIN', email: adminEmail, name: 'Ananya Sharma', password }, { id: null, via: 'cli' });
    const lawyer = await createStaffAccount(db, crypto, { role: 'LAWYER', email: lawyerEmail, name: 'Rakesh Mehta', password }, { id: admin.id, via: 'admin-panel' });
    await db.lawyerProfile.create({
      data: { userId: lawyer.id, city: 'Delhi', barCouncilNo: 'D/1234/2012', workTypes: ['DRAFT', 'STAMP'], payoutPerTaskPaise: 30_000, verifiedById: admin.id },
    });
  });

  it('creates staff accounts with encrypted email and name, and refuses a duplicate email', async () => {
    const row = await db.user.findFirstOrThrow({ where: { role: 'ADMIN' }, select: { id: true, emailEnc: true, nameEnc: true, passwordHash: true } });
    expect(crypto.decryptString(row.emailEnc!, AAD_ROW.userEmail(row.id))).toBe(adminEmail);
    expect(crypto.decryptString(row.nameEnc!, AAD_ROW.userName(row.id))).toBe('Ananya Sharma');
    expect(row.passwordHash).toMatch(/^\$argon2id\$/);
    await expect(
      createStaffAccount(db, crypto, { role: 'ADMIN', email: 'Admin@NaamSaathi.com', name: 'Another Admin', password }, { id: null, via: 'cli' }),
    ).rejects.toBeInstanceOf(StaffAccountExistsError);
    expect(await db.auditLog.count({ where: { action: { in: ['ADMIN_CREATED', 'LAWYER_CREATED'] } } })).toBe(2);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrong = await call('POST', '/api/auth/staff/login', { body: { email: adminEmail, password: 'nope' } });
    const unknown = await call('POST', '/api/auth/staff/login', { body: { email: 'nobody@x.com', password: 'nope' } });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json().message).toBe(unknown.json().message);
  });

  it('logs an admin in with password and email OTP, and writes an audit row', async () => {
    const login = await call('POST', '/api/auth/staff/login', { body: { email: 'ADMIN@naamsaathi.com', password } });
    expect(login.statusCode).toBe(200);
    expect(sent().at(-1)!.channel).toBe('EMAIL');
    const verify = await call('POST', '/api/auth/staff/verify', { body: { challengeId: login.json().challengeId, code: lastCode() } });
    expect(verify.statusCode).toBe(200);
    expect(verify.json().user.role).toBe('ADMIN');
    const at = cookiesOf(verify).ns_at!;
    expect((await call('GET', '/api/admin/me', { cookie: jar({ ns_at: at }) })).json()).toMatchObject({ role: 'ADMIN', name: 'Ananya Sharma' });
    expect((await call('GET', '/api/customer/me', { cookie: jar({ ns_at: at }) })).statusCode).toBe(403);
    expect(await db.auditLog.count({ where: { action: 'STAFF_LOGIN' } })).toBe(1);
    // staff logins do not touch the website's cookies
    expect(Object.keys(cookiesOf(verify)).filter((k) => k.startsWith('ns_web'))).toEqual([]);
  });

  it('lets a lawyer into the lawyer panel only', async () => {
    const login = await call('POST', '/api/auth/staff/login', { body: { email: lawyerEmail, password } });
    const verify = await call('POST', '/api/auth/staff/verify', { body: { challengeId: login.json().challengeId, code: lastCode() } });
    const at = cookiesOf(verify).ns_at!;
    const me = await call('GET', '/api/lawyer/me', { cookie: jar({ ns_at: at }) });
    expect(me.json()).toMatchObject({ role: 'LAWYER', profile: { city: 'Delhi', workTypes: ['DRAFT', 'STAMP'] } });
    expect((await call('GET', '/api/admin/me', { cookie: jar({ ns_at: at }) })).statusCode).toBe(403);
  });

  it('5 wrong passwords lock that address only; the real owner can still log in from elsewhere', async () => {
    const from = (ip: string, pw: string) => h.call('POST', '/api/auth/staff/login', { body: { email: lawyerEmail, password: pw }, ip });
    await db.otpChallenge.deleteMany({}); // a code was sent moments ago: skip the 30-second resend wait
    for (let i = 0; i < 5; i++) expect((await from('203.0.113.7', 'wrong password ' + i)).statusCode).toBe(401);
    expect((await from('203.0.113.7', password)).statusCode).toBe(401); // this address is locked out
    expect((await from('198.51.100.20', password)).statusCode).toBe(200); // the owner, elsewhere, is not
    // unknown emails leave the same trace (no way to tell staff emails by timing or behaviour)
    const before = await db.staffLoginFailure.count();
    await h.call('POST', '/api/auth/staff/login', { body: { email: 'nobody@nowhere.example', password: 'whatever it is' }, ip: '203.0.113.8' });
    expect(await db.staffLoginFailure.count()).toBe(before + 1);
  });

  it('a flood from many addresses (50 an hour) locks the account itself', async () => {
    await db.otpChallenge.deleteMany({});
    for (let i = 0; i < 50; i++) await h.call('POST', '/api/auth/staff/login', { body: { email: lawyerEmail, password: 'flood ' + i }, ip: `192.0.2.${i + 1}` });
    const res = await h.call('POST', '/api/auth/staff/login', { body: { email: lawyerEmail, password }, ip: '198.51.100.21' });
    expect(res.statusCode).toBe(401);
    await db.staffLoginFailure.deleteMany({});
  });
});

describe('one browser, three apps', () => {
  const ORIGIN = { web: 'http://localhost:3000', admin: 'http://localhost:3001', lawyer: 'http://localhost:3002' };
  const password = 'correct horse battery staple';
  let cookies: Record<string, string> = {};
  const from = (app: keyof typeof ORIGIN) => async (method: 'GET' | 'POST', url: string, body?: object) => {
    const res = await h.call(method, url, { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; '), body, headers: { origin: ORIGIN[app] }, ip: '198.51.100.40' });
    for (const c of res.cookies) if (c.value) cookies[c.name] = c.value; else delete cookies[c.name];
    return res;
  };
  const staffIn = async (app: 'admin' | 'lawyer', email: string) => {
    await db.otpChallenge.deleteMany({});
    const l = await from(app)('POST', '/api/auth/staff/login', { email, password });
    return from(app)('POST', '/api/auth/staff/verify', { challengeId: l.json().challengeId, code: lastCode() });
  };

  beforeAll(async () => {
    const env = h.app.get(ENV);
    Object.assign(ORIGIN, { web: new URL(env.WEB_URL).origin, admin: new URL(env.ADMIN_URL).origin, lawyer: new URL(env.LAWYER_URL).origin });
  });

  it('all three logins live side by side, each in its own cookies', async () => {
    await db.otpChallenge.deleteMany({});
    const o = await from('web')('POST', '/api/auth/customer/otp', { mobile: '9000000077' });
    await from('web')('POST', '/api/auth/customer/verify', { challengeId: o.json().challengeId, mobile: '9000000077', code: lastCode(), consent: { processing: true, noticeVersion: PRIVACY_NOTICE_VERSION } });
    expect((await staffIn('admin', 'admin@naamsaathi.com')).statusCode).toBe(200);
    expect((await staffIn('lawyer', 'rakesh@law.example')).statusCode).toBe(200);
    expect(Object.keys(cookies).sort()).toEqual(['ns_admin_at', 'ns_admin_rt', 'ns_lawyer_at', 'ns_lawyer_rt', 'ns_web_at', 'ns_web_in', 'ns_web_rt']);
    expect((await from('web')('GET', '/api/customer/me')).statusCode).toBe(200);
    expect((await from('admin')('GET', '/api/admin/me')).statusCode).toBe(200);
    expect((await from('lawyer')('GET', '/api/lawyer/me')).statusCode).toBe(200);
  });

  it('a page of one app cannot use the login of another', async () => {
    for (const app of ['web', 'lawyer'] as const) expect((await from(app)('GET', '/api/admin/me')).statusCode).toBe(403);
    expect((await from('admin')('GET', '/api/lawyer/me')).statusCode).toBe(403);
    // the shared password route acts on the panel it is called from
    const wrong = await from('lawyer')('POST', '/api/staff/password', { currentPassword: 'not it', newPassword: 'something else 12' });
    expect(wrong.json().code).toBe('WRONG_PASSWORD');
    expect((await from('web')('POST', '/api/staff/password', { currentPassword: password, newPassword: 'something else 12' })).statusCode).toBe(403);
    // several logins and no known app: refused rather than guessed
    const all = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    expect((await h.call('POST', '/api/staff/password', { cookie: all, body: { currentPassword: password, newPassword: 'something else 12' } })).statusCode).toBe(401);
  });

  it('refresh and logout touch only the app they come from', async () => {
    const before = { ...cookies };
    expect((await from('lawyer')('POST', '/api/auth/refresh')).statusCode).toBe(200);
    expect(cookies['ns_lawyer_rt']).not.toBe(before['ns_lawyer_rt']);
    expect(cookies['ns_admin_rt']).toBe(before['ns_admin_rt']);
    expect(cookies['ns_web_rt']).toBe(before['ns_web_rt']);
    expect((await from('admin')('POST', '/api/auth/logout')).statusCode).toBe(200);
    expect((await from('admin')('GET', '/api/admin/me')).statusCode).toBe(401);
    expect((await from('web')('GET', '/api/customer/me')).statusCode).toBe(200);
    expect((await from('lawyer')('GET', '/api/lawyer/me')).statusCode).toBe(200);
    expect(cookies['ns_web_in']).toBe('1');
  });

  it('an admin gets no session on the lawyer panel, nor a lawyer on the admin panel', async () => {
    cookies = {};
    const r = await staffIn('lawyer', 'admin@naamsaathi.com');
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('WRONG_PANEL');
    expect((await staffIn('admin', 'rakesh@law.example')).json().code).toBe('WRONG_PANEL');
    expect(cookies).toEqual({});
  });
});

describe('login and signup bodies are encrypted', () => {
  const server = () => h.app.getHttpAdapter().getInstance();
  const post = (path: string, payload: object) => server().inject({ method: 'POST', url: `/api${path}`, payload });
  const key = async () => (await server().inject({ method: 'GET', url: '/api/auth/key' })).json() as SealKey;
  const login = { email: 'nobody@example.com', password: 'a-long-password' };

  it('refuses a plain body, a tampered one, an old one and one sealed for another route', async () => {
    expect((await post('/auth/staff/login', login)).json().code).toBe('ENCRYPTION_REQUIRED');
    const good = await sealBody(await key(), '/auth/staff/login', login);
    expect(JSON.stringify(good)).not.toContain('nobody@example.com');
    const flipped = Buffer.from(good.data, 'base64');
    flipped[0] = flipped[0]! ^ 1;
    expect((await post('/auth/staff/login', { ...good, data: flipped.toString('base64') })).json().code).toBe('ENCRYPTION_INVALID');
    const old = await sealBody({ ...(await key()), now: Date.now() - 10 * 60_000 }, '/auth/staff/login', login);
    expect((await post('/auth/staff/login', old)).json().code).toBe('ENCRYPTION_INVALID');
    const elsewhere = await sealBody(await key(), '/auth/staff/verify', login);
    expect((await post('/auth/staff/login', elsewhere)).json().code).toBe('ENCRYPTION_INVALID');
    // the good one reaches the login itself (which then says the person is unknown)
    expect((await post('/auth/staff/login', good)).statusCode).toBe(401);
  });
});
