/**
 * End-to-end: one Gazette name change from order to COMPLETED — advance payment, documents,
 * drafts (change request, re-draft, approval, lock), the team's manual steps, hold/resume,
 * balance, completion — plus cancelling. Razorpay is the fake server; files go to memory.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { seedCatalogue } from '../src/catalogue/seed.js';
import { AAD } from '../src/core/crypto.service.js';
import type { PresignedUpload } from '../src/storage/object-storage.js';
import { FakeRazorpay } from './fake-razorpay.js';
import { adminLogin, customerLogin, startHarness, type Harness } from './harness.js';

const rzp = new FakeRazorpay('rzp_test_caseflow1', 'key-' + randomBytes(8).toString('hex'));
let h: Harness;
let priya = '';
let other = '';
let admin = { cookie: '', id: '' };
let orderId = '';
let total = 0;

const detail = async (id = orderId, cookie = priya) => (await h.call('GET', `/api/customer/orders/${id}`, { cookie })).json();
const current = async () => (await detail()).stages.find((s: { status: string }) => s.status === 'current')?.key;
const adminPost = (path: string, body?: object) => h.call('POST', `/api/admin/orders/${orderId}/${path}`, { cookie: admin.cookie, body });
const updatesFor = (id: string) => h.updates.filter(([o]) => o === id).map(([, u]) => u);

async function pay(id: string, kind: string) {
  const c = (await h.call('POST', `/api/customer/orders/${id}/payments`, { cookie: priya, body: { kind, idempotencyKey: randomUUID() } })).json();
  return h.call('POST', `/api/customer/orders/${id}/payments/verify`, { cookie: priya, body: rzp.customerPays(c.razorpayOrderId) });
}

async function uploadAll(id: string) {
  const files: [string, Buffer, string][] = [
    ['id_proof_old_name', Buffer.from('%PDF-1.7 x'), 'application/pdf'],
    ['photos', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]), 'image/jpeg'],
    ['address_proof', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), 'image/png'],
  ];
  for (const [key, bytes, mimeType] of files) {
    const intent = (await h.call('POST', `/api/customer/orders/${id}/documents/upload-url`, { cookie: priya, body: { docTypeKey: key, fileName: 'f', mimeType, sizeBytes: bytes.length } })).json();
    h.storage.browserUpload(intent.upload as PresignedUpload, bytes);
    await h.call('POST', `/api/customer/orders/${id}/documents`, { cookie: priya, body: { uploadToken: intent.uploadToken } });
  }
}

const newOrder = async () =>
  (await h.call('POST', '/api/customer/orders', {
    cookie: priya,
    body: { serviceId: 'gazette', planCode: 'standard', caseType: 'adult', stateCode: 'UP', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } },
  })).json();

beforeAll(async () => {
  const base = await rzp.start();
  h = await startHarness(54_333, { RAZORPAY_KEY_ID: rzp.keyId, RAZORPAY_KEY_SECRET: rzp.keySecret, RAZORPAY_WEBHOOK_SECRET: 'wh-' + randomBytes(8).toString('hex'), RAZORPAY_BASE_URL: base });
  await seedCatalogue(h.db);
  priya = await customerLogin(h, '9876543210');
  other = await customerLogin(h, '9123456780');
  admin = await adminLogin(h);
  const o = await newOrder();
  orderId = o.id;
  total = o.price.totalPaise;
});

afterAll(async () => {
  await h?.close();
  rzp.close();
});

describe('a Gazette case from start to finish', () => {
  it('advance payment starts the case and tells the customer', async () => {
    expect((await pay(orderId, 'ADVANCE')).statusCode).toBe(200);
    expect(await current()).toBe('DOCS_UPLOADED');
    expect(updatesFor(orderId)).toEqual(['PAYMENT_RECEIVED']);
  });

  it('documents in and verified → the case waits for the drafts', async () => {
    await uploadAll(orderId);
    const d = await detail();
    for (const doc of d.documents) {
      expect((await h.call('POST', `/api/admin/documents/${doc.uploads[0].id}/verify`, { cookie: admin.cookie })).statusCode).toBe(200);
    }
    expect(await current()).toBe('DRAFT_APPROVED');
    expect((await detail()).drafts.map((x: { kind: string; status: string }) => `${x.kind}:${x.status}`)).toEqual(['affidavit:NOT_READY', 'newspaper_ad:NOT_READY']);
  });

  it('the team cannot skip a step that waits for the customer', async () => {
    const res = await adminPost('advance', { fromStageKey: 'DRAFT_APPROVED' });
    expect(res.json()).toMatchObject({ code: 'STAGE_NOT_MANUAL', needs: 'approval' });
  });

  it('draft → change request → new version → approval → locked', async () => {
    expect((await adminPost('drafts', { kind: 'will', body: 'x'.repeat(30) })).json().code).toBe('UNKNOWN_DRAFT_KIND');
    const text1 = 'I, PRIYA KUMARI, daughter of ..., do hereby solemnly affirm that I have changed my name to PRIYA SHARMA.';
    const v1 = (await adminPost('drafts', { kind: 'affidavit', body: text1 })).json();
    expect(v1).toMatchObject({ kind: 'affidavit', version: 1, status: 'AWAITING_APPROVAL' });
    expect(updatesFor(orderId).at(-1)).toBe('DRAFT_READY');

    const row = await h.db.draft.findUniqueOrThrow({ where: { id: v1.id }, select: { bodyEnc: true } });
    expect(Buffer.from(row.bodyEnc!).includes(Buffer.from('PRIYA'))).toBe(false);
    expect(h.crypto.decryptString(row.bodyEnc!, AAD.draftBody)).toBe(text1);

    const base = `/api/customer/orders/${orderId}/drafts/${v1.id}`;
    expect((await h.call('POST', `${base}/approve`, { cookie: other })).statusCode).toBe(404);
    const ask = await h.call('POST', `${base}/request-changes`, { cookie: priya, body: { message: "Please add my father's name: Ram Kumar" } });
    expect(ask.json().status).toBe('CHANGES_REQUESTED');
    const forAdmin = (await h.call('GET', `/api/admin/orders/${orderId}`, { cookie: admin.cookie })).json();
    expect(forAdmin.drafts[0].latest).toMatchObject({ version: 1, status: 'CHANGES_REQUESTED', changeRequest: "Please add my father's name: Ram Kumar" });

    const v2 = (await adminPost('drafts', { kind: 'affidavit', body: text1.replace('...', 'Ram Kumar') })).json();
    expect(v2.version).toBe(2);
    expect((await h.call('POST', `${base}/approve`, { cookie: priya })).json().code).toBe('DRAFT_NOT_AWAITING');
    const ok = await h.call('POST', `/api/customer/orders/${orderId}/drafts/${v2.id}/approve`, { cookie: priya });
    expect(ok.json()).toMatchObject({ status: 'APPROVED', orderStageKey: null }); // the ad text is still pending
    expect((await adminPost('drafts', { kind: 'affidavit', body: 'changed after approval ...........' })).json().code).toBe('DRAFT_LOCKED');

    const d = await detail();
    expect(d.drafts[0]).toMatchObject({ kind: 'affidavit', status: 'APPROVED', latest: { version: 2 }, history: [{ version: 1, status: 'SUPERSEDED' }] });
  });

  it('a draft prints as a PDF: the customer gets their own shown versions; the admin any, with e-stamp space (audited)', async () => {
    const [v1, v2] = await h.db.draft.findMany({ where: { orderId, kind: 'affidavit' }, orderBy: { version: 'asc' }, select: { id: true } });
    const own = await h.call('GET', `/api/customer/orders/${orderId}/drafts/${v2!.id}/pdf`, { cookie: priya });
    expect(own.statusCode).toBe(200);
    expect(own.headers['content-type']).toBe('application/pdf');
    expect(own.headers['content-disposition']).toMatch(/^attachment; filename="NS-\d+-affidavit-v2\.pdf"$/);
    expect(own.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await h.call('GET', `/api/customer/orders/${orderId}/drafts/${v1!.id}/pdf`, { cookie: priya })).statusCode).toBe(404); // superseded
    expect((await h.call('GET', `/api/customer/orders/${orderId}/drafts/${v2!.id}/pdf`, { cookie: other })).statusCode).toBe(404);
    expect((await h.call('GET', `/api/admin/orders/${orderId}/drafts/${v2!.id}/pdf`, { cookie: priya })).statusCode).toBe(403);

    const adminPdf = await h.call('GET', `/api/admin/orders/${orderId}/drafts/${v1!.id}/pdf?topSpaceMm=120`, { cookie: admin.cookie });
    expect(adminPdf.statusCode).toBe(200);
    expect(adminPdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await h.call('GET', `/api/admin/orders/${orderId}/drafts/${v2!.id}/pdf?topSpaceMm=500`, { cookie: admin.cookie })).statusCode).toBe(400);
    expect((await h.call('GET', `/api/admin/orders/${orderId}/drafts/${v2!.id}/pdf?x=1`, { cookie: admin.cookie })).statusCode).toBe(400);
    expect(await h.db.auditLog.count({ where: { action: 'DRAFT_PDF_VIEWED', entityId: v1!.id, actorRole: 'ADMIN' } })).toBe(1);
  });

  it('approving the last draft moves the case on by itself', async () => {
    const ad = (await adminPost('drafts', { kind: 'newspaper_ad', body: 'I, PRIYA KUMARI, R/o Lucknow, have changed my name to PRIYA SHARMA.' })).json();
    const res = await h.call('POST', `/api/customer/orders/${orderId}/drafts/${ad.id}/approve`, { cookie: priya });
    expect(res.json().orderStageKey).toBe('AFFIDAVIT_NOTARISED');
  });

  it('manual steps: a stale screen cannot skip, hold blocks, resume continues', async () => {
    expect((await adminPost('advance', { fromStageKey: 'DRAFT_APPROVED' })).json()).toMatchObject({ code: 'STAGE_CHANGED', stageKey: 'AFFIDAVIT_NOTARISED' });
    expect((await adminPost('advance', { fromStageKey: 'AFFIDAVIT_NOTARISED' })).json()).toEqual({ state: 'IN_PROGRESS', stageKey: 'NEWSPAPER_PUBLISHED' });

    expect((await adminPost('hold', { reason: 'Waiting for the newspaper' })).statusCode).toBe(400); // codes only, no free text
    expect((await adminPost('hold', { reason: 'WAITING_FOR_GOVERNMENT' })).json().state).toBe('ON_HOLD');
    expect((await adminPost('advance', { fromStageKey: 'NEWSPAPER_PUBLISHED' })).json().code).toBe('ORDER_NOT_ACTIVE');
    expect((await adminPost('resume')).json()).toEqual({ state: 'IN_PROGRESS', stageKey: 'NEWSPAPER_PUBLISHED' });
    expect(updatesFor(orderId).slice(-3)).toEqual(['STAGE_CHANGED', 'ON_HOLD', 'RESUMED']);
  });

  it('the last step needs the balance paid, then the case completes', async () => {
    for (const from of ['NEWSPAPER_PUBLISHED', 'ORIGINALS_COLLECTED', 'GAZETTE_SUBMITTED']) {
      expect((await adminPost('advance', { fromStageKey: from })).statusCode).toBe(200);
    }
    expect(await current()).toBe('GAZETTE_PUBLISHED');
    const due = (await adminPost('advance', { fromStageKey: 'GAZETTE_PUBLISHED' })).json();
    expect(due).toMatchObject({ code: 'BALANCE_DUE', duePaise: total - Math.ceil(total / 2) });

    expect((await detail()).payNow.balancePaise).toBe(due.duePaise);
    expect((await pay(orderId, 'BALANCE')).statusCode).toBe(200);
    expect((await adminPost('advance', { fromStageKey: 'GAZETTE_PUBLISHED' })).json()).toEqual({ state: 'COMPLETED', stageKey: 'GAZETTE_PUBLISHED' });

    const d = await detail();
    expect(d.state).toBe('COMPLETED');
    expect(d.stages.every((s: { status: string }) => s.status === 'done')).toBe(true);
    expect(updatesFor(orderId).at(-1)).toBe('COMPLETED');

    // the 90-day clock for deleting documents has started
    const docs = await h.db.document.findMany({ where: { orderId }, select: { deleteAfter: true } });
    const days = (docs[0]!.deleteAfter!.getTime() - Date.now()) / 86_400_000;
    expect(docs.every((x) => x.deleteAfter)).toBe(true);
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThan(90.1);
  });

  it('the timeline holds template keys and codes, never free text', async () => {
    const d = await detail();
    const types = d.timeline.map((e: { type: string }) => e.type);
    for (const t of ['ORDER_CREATED', 'PAYMENT_CAPTURED', 'DRAFT_READY', 'DRAFT_CHANGES_REQUESTED', 'DRAFT_APPROVED', 'ORDER_ON_HOLD', 'ORDER_RESUMED', 'ORDER_COMPLETED']) {
      expect(types).toContain(t);
    }
    expect(JSON.stringify(d.timeline)).not.toMatch(/Ram Kumar|PRIYA|father/);
    const actions = await h.db.auditLog.findMany({ where: { entityId: orderId }, select: { action: true } });
    expect(actions.map((a) => a.action)).toEqual(expect.arrayContaining(['ORDER_STAGE_ADVANCED', 'ORDER_ON_HOLD', 'ORDER_RESUMED', 'ORDER_COMPLETED']));
  });
});

describe('cancelling', () => {
  it('a customer can cancel an unpaid order, not a paid one', async () => {
    const unpaid = await newOrder();
    expect((await h.call('POST', `/api/customer/orders/${unpaid.id}/cancel`, { cookie: other })).statusCode).toBe(404);
    expect((await h.call('POST', `/api/customer/orders/${unpaid.id}/cancel`, { cookie: priya })).json()).toEqual({ state: 'CANCELLED' });
    expect((await h.call('POST', `/api/customer/orders/${orderId}/cancel`, { cookie: priya })).json().code).toBe('CANNOT_CANCEL');
  });

  it('the team cancels a paid order and is told how much to refund', async () => {
    const paid = await newOrder();
    await pay(paid.id, 'FULL');
    const res = await h.call('POST', `/api/admin/orders/${paid.id}/cancel`, { cookie: admin.cookie, body: { reason: 'NOT_ELIGIBLE' } });
    expect(res.json()).toEqual({ state: 'CANCELLED', refundablePaise: paid.price.totalPaise });
    expect(updatesFor(paid.id).at(-1)).toBe('CANCELLED');
    expect((await h.call('POST', `/api/admin/orders/${paid.id}/cancel`, { cookie: admin.cookie, body: { reason: 'OTHER' } })).json().code).toBe('ORDER_CLOSED');
    expect((await h.call('POST', `/api/admin/orders/${paid.id}/advance`, { cookie: priya, body: { fromStageKey: 'PAID' } })).statusCode).toBe(403);
  });
});
