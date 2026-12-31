/**
 * End-to-end: DPDP rights — consent given and withdrawn, data requests answered, the customer's
 * own data export, erasure by the team — and the retention clean-up that deletes files.
 */
import { PRIVACY_NOTICE_VERSION } from '@naamsaathi/shared';
import { seedCatalogue } from '../src/catalogue/seed.js';
import { AAD, AAD_ROW } from '../src/core/crypto.service.js';
import { RetentionService } from '../src/privacy/retention.service.js';
import type { PresignedUpload } from '../src/storage/object-storage.js';
import { adminLogin, customerLogin, startHarness, type Harness } from './harness.js';

let h: Harness;
let priya = '';
let priyaId = '';
let admin = { cookie: '', id: '' };
const MOBILE = '9876543210';

const me = (path: string, method: 'GET' | 'POST' = 'GET', body?: object, cookie = priya) => h.call(method, `/api/customer/privacy${path}`, { cookie, body });
const order = async () =>
  (await h.call('POST', '/api/customer/orders', {
    cookie: priya,
    body: { serviceId: 'gazette', planCode: 'basic', caseType: 'adult', stateCode: 'DL', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } },
  })).json();
async function uploadPhoto(orderId: string) {
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]);
  const intent = (await h.call('POST', `/api/customer/orders/${orderId}/documents/upload-url`, { cookie: priya, body: { docTypeKey: 'photos', fileName: 'Priya photo.jpg', mimeType: 'image/jpeg', sizeBytes: bytes.length } })).json();
  h.storage.browserUpload(intent.upload as PresignedUpload, bytes);
  return (await h.call('POST', `/api/customer/orders/${orderId}/documents`, { cookie: priya, body: { uploadToken: intent.uploadToken } })).json();
}

beforeAll(async () => {
  h = await startHarness(54_335);
  await seedCatalogue(h.db);
  priya = await customerLogin(h, MOBILE);
  priyaId = (await h.db.user.findFirstOrThrow({ where: { role: 'CUSTOMER' }, select: { id: true } })).id;
  await h.db.user.update({ where: { id: priyaId }, data: { nameEnc: h.crypto.encryptString('Priya Kumari', AAD_ROW.userName(priyaId)), emailEnc: h.crypto.encryptString('priya@example.com', AAD_ROW.userEmail(priyaId)) } });
  admin = await adminLogin(h);
});

afterAll(async () => {
  await h?.close();
});

describe('responses are never cached', () => {
  it('personal data says no-store; the public catalogue may be cached', async () => {
    expect((await me('')).headers['cache-control']).toBe('no-store');
    expect((await h.call('GET', '/api/customer/me', { cookie: priya })).headers['cache-control']).toBe('no-store');
    expect((await h.call('GET', '/api/catalogue/services')).headers['cache-control']).toBe('public, max-age=60');
  });
});

describe('consent', () => {
  it('marketing: off by default, given and withdrawn in one call each', async () => {
    expect((await me('')).json()).toMatchObject({ processing: true, marketing: false, noticeVersion: PRIVACY_NOTICE_VERSION });
    expect((await me('/consents/marketing', 'POST', { give: true, noticeVersion: '2020-01' })).json().code).toBe('NOTICE_OUTDATED');
    expect((await me('/consents/marketing', 'POST', { give: true, noticeVersion: PRIVACY_NOTICE_VERSION })).json()).toEqual({ marketing: true });
    expect((await me('')).json().marketing).toBe(true);
    expect((await me('/consents/marketing', 'POST', { give: false, noticeVersion: PRIVACY_NOTICE_VERSION })).json()).toEqual({ marketing: false });
    const rows = await h.db.consent.findMany({ where: { userId: priyaId, purpose: 'MARKETING' }, select: { withdrawnAt: true, ipEnc: true } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.withdrawnAt).not.toBeNull();
    expect(rows[0]!.ipEnc).not.toBeNull();
  });
});

describe('data requests', () => {
  let requestId = '';

  it('the customer asks; the details are stored encrypted; at most 5 open at once', async () => {
    const res = await me('/requests', 'POST', { type: 'CORRECTION', details: 'My email is wrong, please change it to the new one.' });
    expect(res.statusCode).toBe(201);
    requestId = res.json().id;
    const due = (new Date(res.json().dueAt).getTime() - Date.now()) / 86_400_000;
    expect(Math.round(due)).toBe(30);
    const row = await h.db.dataRequest.findUniqueOrThrow({ where: { id: requestId }, select: { detailsEnc: true } });
    expect(Buffer.from(row.detailsEnc!).includes(Buffer.from('email'))).toBe(false);
    for (let i = 0; i < 4; i++) await me('/requests', 'POST', { type: 'GRIEVANCE', details: `Grievance number ${i + 1} about the service.` });
    expect((await me('/requests', 'POST', { type: 'ACCESS', details: 'Please send me all my data.' })).json().code).toBe('TOO_MANY_OPEN_REQUESTS');
  });

  it('the team sees them soonest-due first, reads one (audited) and answers; the customer is told', async () => {
    const list = (await h.call('GET', '/api/admin/data-requests?status=OPEN', { cookie: admin.cookie })).json();
    expect(list.items).toHaveLength(5);
    expect(list.items[0]).toMatchObject({ id: requestId, type: 'CORRECTION', overdue: false });
    expect(JSON.stringify(list)).not.toContain('email is wrong');
    const d = (await h.call('GET', `/api/admin/data-requests/${requestId}`, { cookie: admin.cookie })).json();
    expect(d.details).toContain('email is wrong');
    expect(await h.db.auditLog.count({ where: { action: 'DATA_REQUEST_VIEWED' } })).toBe(1);

    const answer = { response: 'We have corrected your email address. Thank you.', close: true };
    expect((await h.call('POST', `/api/admin/data-requests/${requestId}/respond`, { cookie: admin.cookie, body: answer })).json()).toEqual({ id: requestId, status: 'CLOSED' });
    expect(h.updates.at(-1)).toEqual([priyaId, 'DATA_REQUEST_ANSWERED']);
    expect((await h.call('POST', `/api/admin/data-requests/${requestId}/respond`, { cookie: admin.cookie, body: answer })).json().code).toBe('REQUEST_CLOSED');
    const mine = (await me('')).json().requests.find((r: { id: string }) => r.id === requestId);
    expect(mine).toMatchObject({ status: 'CLOSED', response: 'We have corrected your email address. Thank you.' });
    expect((await h.call('GET', '/api/admin/data-requests', { cookie: priya })).statusCode).toBe(403);
  });
});

describe('access: my data', () => {
  it('downloads everything held about me, decrypted, as a file; audited', async () => {
    const o = await order();
    await uploadPhoto(o.id);
    const res = await me('/export');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="naamsaathi-my-data.json"');
    expect(res.headers['cache-control']).toBe('no-store');
    const data = res.json();
    expect(data.profile).toMatchObject({ name: 'Priya Kumari', mobile: `+91${MOBILE}`, email: 'priya@example.com' });
    expect(data.orders[0]).toMatchObject({ form: { answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } }, documents: [{ docTypeKey: 'photos', fileName: 'Priya photo.jpg' }] });
    expect(data.consents.map((c: { purpose: string }) => c.purpose)).toEqual(['PROCESSING', 'MARKETING']);
    expect(data.requests[0].details).toContain('email is wrong');
    expect(await h.db.auditLog.count({ where: { action: 'DATA_EXPORTED', actorId: priyaId } })).toBe(1);
  });
});

describe('withdrawing consent to processing', () => {
  let unpaid = '';
  let paid = '';

  it('stops the work: unpaid orders cancelled, paid ones on hold, an erasure request opened', async () => {
    unpaid = (await order()).id;
    await uploadPhoto(unpaid);
    paid = (await order()).id;
    await h.db.order.update({ where: { id: paid }, data: { state: 'IN_PROGRESS', paidPaise: 100 } });
    await h.db.dataRequest.updateMany({ where: { userId: priyaId }, data: { status: 'CLOSED' } }); // free the 5-request cap

    const res = (await me('/consents/processing/withdraw', 'POST')).json();
    expect(res).toMatchObject({ processing: false, ordersOnHold: 1, erasureRequestId: expect.any(String) });
    expect(res.cancelledOrders).toBeGreaterThanOrEqual(2); // this one and the order from the export test
    expect((await h.db.order.findUniqueOrThrow({ where: { id: unpaid }, select: { state: true } })).state).toBe('CANCELLED');
    expect((await h.db.order.findUniqueOrThrow({ where: { id: paid }, select: { state: true } })).state).toBe('ON_HOLD');
    const docs = await h.db.document.findMany({ where: { orderId: unpaid }, select: { deleteAfter: true } });
    expect(docs.every((d) => d.deleteAfter && d.deleteAfter.getTime() <= Date.now())).toBe(true);

    expect((await me('')).json()).toMatchObject({ processing: false, marketing: false });
    expect((await h.call('POST', '/api/customer/orders', { cookie: priya, body: { serviceId: 'gazette', planCode: 'basic', caseType: 'adult', stateCode: 'DL', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } } })).json().code).toBe('CONSENT_REQUIRED');
    expect((await me('/consents/processing/withdraw', 'POST')).json().code).toBe('NO_ACTIVE_CONSENT');
  });

  it('takes no new document, address or courier details; an upload begun before is refused too', async () => {
    const post = (path: string, body: object) => h.call('POST', `/api/customer/orders/${paid}/${path}`, { cookie: priya, body });
    const intent = { docTypeKey: 'photos', fileName: 'p.jpg', mimeType: 'image/jpeg', sizeBytes: 6 };
    expect((await post('documents/upload-url', intent)).json().code).toBe('CONSENT_REQUIRED');
    expect((await post('delivery', { name: 'Priya Sharma', line1: '12 Park Street', city: 'New Delhi', stateCode: 'DL', pincode: '110001' })).json().code).toBe('CONSENT_REQUIRED');

    // a link taken while consent was there cannot be used after it is withdrawn
    await me('/consents/processing', 'POST', { processing: true, noticeVersion: PRIVACY_NOTICE_VERSION });
    const begun = (await post('documents/upload-url', intent)).json();
    h.storage.browserUpload(begun.upload as PresignedUpload, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]));
    await me('/consents/processing/withdraw', 'POST');
    expect((await post('documents', { uploadToken: begun.uploadToken })).json().code).toBe('CONSENT_REQUIRED');
    expect(await h.db.document.count({ where: { orderId: paid } })).toBe(0);
  });

  it('consent can be given again', async () => {
    expect((await me('/consents/processing', 'POST', { processing: true, noticeVersion: PRIVACY_NOTICE_VERSION })).json()).toEqual({ processing: true });
  });
});

describe('retention clean-up', () => {
  it('deletes due files from storage, then their rows; purges spent codes and old sessions', async () => {
    const due = await h.db.document.findMany({ where: { deleteAfter: { lte: new Date() } }, select: { s3Key: true } });
    expect(due.length).toBeGreaterThan(0);
    expect(due.every((d) => h.storage.objects.has(d.s3Key))).toBe(true);
    await h.db.otpChallenge.create({ data: { targetBidx: new Uint8Array(32), purpose: 'CUSTOMER_LOGIN', channel: 'SMS', codeHash: new Uint8Array(32), expiresAt: new Date(Date.now() - 3 * 86_400_000) } });

    const r = await h.app.get(RetentionService).run();
    expect(r.documents).toBe(due.length);
    expect(r.otpChallenges).toBeGreaterThanOrEqual(1);
    expect(due.some((d) => h.storage.objects.has(d.s3Key))).toBe(false);
    expect(await h.db.document.count({ where: { deleteAfter: { lte: new Date() } } })).toBe(0);
    expect((await h.app.get(RetentionService).run()).documents).toBe(0); // nothing left: safe to run again
  });
});

describe('erasure by the team', () => {
  it('waits until no paid order is open', async () => {
    const res = (await h.call('POST', `/api/admin/customers/${priyaId}/erase`, { cookie: admin.cookie })).json();
    expect(res).toMatchObject({ code: 'OPEN_ORDERS', caseNos: [expect.stringMatching(/^NS-\d+$/)] });
  });

  it('removes personal data everywhere, keeps payments, and frees the mobile number', async () => {
    const held = await h.db.order.findFirstOrThrow({ where: { customerId: priyaId, state: 'ON_HOLD' }, select: { id: true } });
    await uploadPhoto(held.id); // a document on the open order too
    await h.call('POST', `/api/admin/orders/${held.id}/cancel`, { cookie: admin.cookie, body: { reason: 'CONSENT_WITHDRAWN' } });
    await h.db.notificationLog.create({ data: { userId: priyaId, channel: 'EMAIL', template: 'ORDER_COMPLETED', status: 'FAILED', error: 'MessageRejected' } });

    const res = await h.call('POST', `/api/admin/customers/${priyaId}/erase`, { cookie: admin.cookie });
    expect(res.json()).toMatchObject({ id: priyaId, erased: true });
    expect(await h.db.notificationLog.count({ where: { userId: priyaId } })).toBe(0); // delivery logs go too

    const u = await h.db.user.findUniqueOrThrow({ where: { id: priyaId }, select: { nameEnc: true, mobileEnc: true, mobileBidx: true, emailEnc: true, status: true, erasedAt: true } });
    expect(u).toMatchObject({ nameEnc: null, mobileEnc: null, mobileBidx: null, emailEnc: null, status: 'INACTIVE' });
    expect(u.erasedAt).not.toBeNull();
    const orders = await h.db.order.findMany({ where: { customerId: priyaId }, select: { formDataEnc: true, deliveryAddressEnc: true } });
    expect(orders.every((o) => JSON.stringify(h.crypto.decryptJson(o.formDataEnc, AAD.orderForm)) === '{"erased":true}')).toBe(true);
    expect(await h.db.consent.count({ where: { userId: priyaId, ipEnc: { not: null } } })).toBe(0);
    expect(await h.db.dataRequest.count({ where: { userId: priyaId, detailsEnc: { not: null } } })).toBe(0);
    expect(await h.db.dataRequest.count({ where: { userId: priyaId, type: 'ERASURE', status: 'CLOSED' } })).toBe(1);
    expect(await h.db.session.count({ where: { userId: priyaId } })).toBe(0);
    expect(await h.db.auditLog.count({ where: { action: 'CUSTOMER_ERASED', actorId: admin.id } })).toBe(1);
    expect((await h.call('POST', `/api/admin/customers/${priyaId}/erase`, { cookie: admin.cookie })).json().code).toBe('ALREADY_ERASED');

    // the next clean-up removes the remaining files
    await h.app.get(RetentionService).run();
    expect(await h.db.document.count({ where: { order: { customerId: priyaId } } })).toBe(0);

    // the same mobile can start again as a brand-new account
    const again = await customerLogin(h, MOBILE);
    const fresh = (await h.call('GET', '/api/customer/me', { cookie: again })).json();
    expect(fresh.id).not.toBe(priyaId);
    expect(fresh.mobile).toBe(`+91${MOBILE}`);
  });
});
