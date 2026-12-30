/** End-to-end checks for the fixes from the pre-launch security review. */
import { randomBytes } from 'node:crypto';
import { OtpService } from '../src/auth/otp.service.js';
import { seedCatalogue } from '../src/catalogue/seed.js';
import { adminLogin, caseLawyer, customerLogin, staffLogin, startHarness, type Harness } from './harness.js';

let h: Harness;
let otp: OtpService;
let admin = { cookie: '', id: '' };

beforeAll(async () => {
  h = await startHarness(54_342);
  await seedCatalogue(h.db);
  otp = h.app.get(OtpService);
  admin = await adminLogin(h);
});

afterAll(async () => {
  await h?.close();
});

describe('login codes', () => {
  it('guesses sent all at once still get 5 attempts in total; after that even the right code fails', async () => {
    const target = h.crypto.blindIndex('mobile', '+919000000001');
    const { challengeId, code } = await otp.issue({ targetBidx: target, purpose: 'CUSTOMER_LOGIN', channel: 'SMS', ipBidx: null });
    const wrong = code === '000000' ? '111111' : '000000';
    const results = await Promise.allSettled(Array.from({ length: 25 }, () => otp.check({ challengeId, purpose: 'CUSTOMER_LOGIN', code: wrong })));
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    const row = await h.db.otpChallenge.findUniqueOrThrow({ where: { id: challengeId }, select: { attempts: true } });
    expect(row.attempts).toBe(5);
    await expect(otp.check({ challengeId, purpose: 'CUSTOMER_LOGIN', code })).rejects.toThrow();
  });

  it('the right code does not use up an attempt (consent can be asked and the code sent again)', async () => {
    const target = h.crypto.blindIndex('mobile', '+919000000002');
    const { challengeId, code } = await otp.issue({ targetBidx: target, purpose: 'CUSTOMER_LOGIN', channel: 'SMS', ipBidx: null });
    for (let i = 0; i < 6; i++) await otp.check({ challengeId, purpose: 'CUSTOMER_LOGIN', code });
    expect((await h.db.otpChallenge.findUniqueOrThrow({ where: { id: challengeId }, select: { attempts: true } })).attempts).toBe(0);
  });

  it('a system-wide hourly ceiling stops mass code requests (SMS bill)', async () => {
    const filler = Array.from({ length: 500 }, () => ({
      targetBidx: new Uint8Array(randomBytes(32)),
      purpose: 'CUSTOMER_LOGIN' as const,
      channel: 'SMS' as const,
      codeHash: new Uint8Array(randomBytes(32)),
      expiresAt: new Date(Date.now() + 60_000),
    }));
    await h.db.otpChallenge.createMany({ data: filler });
    await expect(otp.issue({ targetBidx: h.crypto.blindIndex('mobile', '+919000000003'), purpose: 'CUSTOMER_LOGIN', channel: 'SMS', ipBidx: null })).rejects.toMatchObject({ status: 429 });
    await h.db.otpChallenge.deleteMany({});
  });
});

describe('sessions end at once', () => {
  it('a closed session cannot use its access cookie, even though the cookie has not expired', async () => {
    const cookie = await customerLogin(h, '9000000004');
    const user = await h.db.user.findFirstOrThrow({ where: { role: 'CUSTOMER' }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    await h.db.session.updateMany({ where: { userId: user.id }, data: { revokedAt: new Date() } });
    expect((await h.call('GET', '/api/customer/me', { cookie })).statusCode).toBe(401);
  });

  it('a switched-off staff account is refused straight away', async () => {
    admin = { ...admin, cookie: (await staffLogin(h, 'ops@naamsaathi.com', 'correct horse battery staple')).cookie }; // a fresh session (a checked one is remembered for 30 s)
    await h.db.user.update({ where: { id: admin.id }, data: { status: 'INACTIVE' } });
    try {
      expect((await h.call('GET', '/api/admin/me', { cookie: admin.cookie })).statusCode).toBe(401);
    } finally {
      await h.db.user.update({ where: { id: admin.id }, data: { status: 'ACTIVE' } });
      admin = { ...admin, cookie: (await staffLogin(h, 'ops@naamsaathi.com', 'correct horse battery staple')).cookie };
    }
  });
});

describe('lawyers never get contact details', () => {
  it('a draft with a mobile number or email is refused', async () => {
    await h.db.otpChallenge.deleteMany({});
    const priya = await customerLogin(h, '9000000005');
    const order = (await h.call('POST', '/api/customer/orders', { cookie: priya, body: { serviceId: 'gazette', planCode: 'basic', caseType: 'adult', stateCode: 'DL', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } } })).json();
    await h.db.order.update({ where: { id: order.id }, data: { state: 'IN_PROGRESS' } });
    const lawyer = await caseLawyer(h, admin.id);
    await lawyer.give(order.id);
    for (const body of ['I, PRIYA KUMARI, can be reached on 98765 43210 for this affidavit.', 'I, PRIYA KUMARI, email priya@example.com, affirm as follows.']) {
      const r = await h.call('POST', `/api/lawyer/orders/${order.id}/drafts`, { cookie: lawyer.cookie, body: { kind: 'affidavit', body } });
      expect(r.statusCode, body).toBe(400);
    }
    expect((await h.call('POST', `/api/lawyer/orders/${order.id}/drafts`, { cookie: lawyer.cookie, body: { kind: 'affidavit', body: 'I, PRIYA KUMARI, resident of Lucknow, affirm that I have changed my name.' } })).statusCode).toBe(201);
  });
});

describe('uploads cannot be swapped or replayed', () => {
  it('a token works once; the stored file is exactly the checked bytes and is never overwritten', async () => {
    const { createHash } = await import('node:crypto');
    const cookie = await customerLogin(h, '9000000006');
    const order = (await h.call('POST', '/api/customer/orders', { cookie, body: { serviceId: 'gazette', planCode: 'basic', caseType: 'adult', stateCode: 'DL', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } } })).json();
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer\n%%EOF');
    const intent = (await h.call('POST', `/api/customer/orders/${order.id}/documents/upload-url`, { cookie, body: { docTypeKey: 'address_proof', fileName: 'bill.pdf', mimeType: 'application/pdf', sizeBytes: pdf.length } })).json();
    h.storage.browserUpload(intent.upload, pdf);
    const first = await h.call('POST', `/api/customer/orders/${order.id}/documents`, { cookie, body: { uploadToken: intent.uploadToken } });
    expect(first.statusCode).toBe(201);
    const doc = await h.db.document.findFirstOrThrow({ where: { orderId: order.id }, select: { s3Key: true, sha256: true } });
    expect(Buffer.from(doc.sha256).equals(createHash('sha256').update(h.storage.objects.get(doc.s3Key)!).digest())).toBe(true);

    // the same token again, with another file posted to the same form
    const other = Buffer.from('%PDF-1.7\n% a different file\n%%EOF');
    h.storage.browserUpload(intent.upload, other);
    const replay = await h.call('POST', `/api/customer/orders/${order.id}/documents`, { cookie, body: { uploadToken: intent.uploadToken } });
    expect(replay.statusCode).toBe(409);
    expect(replay.json().code).toBe('UPLOAD_ALREADY_USED');
    expect(h.storage.objects.get(doc.s3Key)!.equals(pdf)).toBe(true); // the saved file is untouched
    expect(await h.db.document.count({ where: { orderId: order.id } })).toBe(1);
  });
});

describe('personal data does not linger', () => {
  it('an unpaid order untouched for 30 days is closed and its documents get a deletion date', async () => {
    const { RetentionService } = await import('../src/privacy/retention.service.js');
    const cookie = await customerLogin(h, '9000000007');
    const order = (await h.call('POST', '/api/customer/orders', { cookie, body: { serviceId: 'gazette', planCode: 'basic', caseType: 'adult', stateCode: 'DL', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } } })).json();
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
    const intent = (await h.call('POST', `/api/customer/orders/${order.id}/documents/upload-url`, { cookie, body: { docTypeKey: 'photos', fileName: 'me.jpg', mimeType: 'image/jpeg', sizeBytes: jpeg.length } })).json();
    h.storage.browserUpload(intent.upload, jpeg);
    expect((await h.call('POST', `/api/customer/orders/${order.id}/documents`, { cookie, body: { uploadToken: intent.uploadToken } })).statusCode).toBe(201);
    await h.db.order.update({ where: { id: order.id }, data: { lastActivityAt: new Date(Date.now() - 31 * 86_400_000) } });

    const r = await h.app.get(RetentionService).run();
    expect(r.abandonedOrders).toBeGreaterThanOrEqual(1);
    expect(await h.db.order.findUniqueOrThrow({ where: { id: order.id }, select: { state: true } })).toEqual({ state: 'CANCELLED' });
    const d = await h.db.document.findFirstOrThrow({ where: { orderId: order.id }, select: { deleteAfter: true } });
    expect(d.deleteAfter!.getTime()).toBeGreaterThan(Date.now() + 89 * 86_400_000);
  });
});
