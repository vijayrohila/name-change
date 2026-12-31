/**
 * End-to-end: one Gazette name change from order to COMPLETED — advance payment, documents,
 * drafts (change request, re-draft, approval, lock), the team's manual steps, hold/resume,
 * balance, completion — plus cancelling. Razorpay is the fake server; files go to memory.
 */
import { STEP_TASKS, stepMissing } from '@naamsaathi/shared';
import { PRIVACY_NOTICE_VERSION } from '@naamsaathi/shared';
import { randomBytes, randomUUID } from 'node:crypto';
import { seedCatalogue } from '../src/catalogue/seed.js';
import { AAD } from '../src/core/crypto.service.js';
import type { PresignedUpload } from '../src/storage/object-storage.js';
import { FakeRazorpay } from './fake-razorpay.js';
import { adminLogin, caseLawyer, customerLogin, finishedFile, startHarness, type Harness } from './harness.js';

const rzp = new FakeRazorpay('rzp_test_caseflow1', 'key-' + randomBytes(8).toString('hex'));
let h: Harness;
let priya = '';
let other = '';
let admin = { cookie: '', id: '' };
let lawyer: Awaited<ReturnType<typeof caseLawyer>>;
let taskId = '';
let orderId = '';
let total = 0;

const detail = async (id = orderId, cookie = priya) => (await h.call('GET', `/api/customer/orders/${id}`, { cookie })).json();
const current = async () => (await detail()).stages.find((s: { status: string }) => s.status === 'current')?.key;
const lawyerPost = (path: string, body?: object) => h.call('POST', `/api/lawyer/orders/${orderId}/${path}`, { cookie: lawyer.cookie, body });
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
  lawyer = await caseLawyer(h, admin.id);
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
    taskId = await lawyer.give(orderId);
  });

  it('documents in and verified → the case waits for the drafts', async () => {
    await uploadAll(orderId);
    expect(h.updates).toContainEqual([lawyer.id, 'CASE_NEEDS_YOU']); // everything is uploaded
    const d = await detail();
    for (const doc of d.documents) {
      expect((await lawyerPost(`documents/${doc.uploads[0].id}/verify`)).statusCode).toBe(200);
    }
    expect(await current()).toBe('DRAFT_APPROVED');
    expect((await detail()).drafts.map((x: { kind: string; status: string }) => `${x.kind}:${x.status}`)).toEqual(['affidavit:NOT_READY', 'newspaper_ad:NOT_READY']);
  });

  it('the lawyer cannot skip a step that waits for the customer', async () => {
    const res = await lawyerPost('advance', { fromStageKey: 'DRAFT_APPROVED' });
    expect(res.json()).toMatchObject({ code: 'STAGE_NOT_MANUAL', needs: 'approval' });
  });

  it('draft → change request → new version → approval → locked', async () => {
    expect((await lawyerPost('drafts', { kind: 'will', body: 'x'.repeat(30) })).json().code).toBe('UNKNOWN_DRAFT_KIND');
    const text1 = 'I, PRIYA KUMARI, daughter of ..., do hereby solemnly affirm that I have changed my name to PRIYA SHARMA.';
    const v1 = (await lawyerPost('drafts', { kind: 'affidavit', body: text1 })).json();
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

    const v2 = (await lawyerPost('drafts', { kind: 'affidavit', body: text1.replace('...', 'Ram Kumar') })).json();
    expect(v2.version).toBe(2);
    expect((await h.call('POST', `${base}/approve`, { cookie: priya })).json().code).toBe('DRAFT_NOT_AWAITING');
    const ok = await h.call('POST', `/api/customer/orders/${orderId}/drafts/${v2.id}/approve`, { cookie: priya });
    expect(ok.json()).toMatchObject({ status: 'APPROVED', orderStageKey: null }); // the ad text is still pending
    expect((await lawyerPost('drafts', { kind: 'affidavit', body: 'changed after approval ...........' })).json().code).toBe('DRAFT_LOCKED');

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
    const ad = (await lawyerPost('drafts', { kind: 'newspaper_ad', body: 'I, PRIYA KUMARI, R/o Lucknow, have changed my name to PRIYA SHARMA.' })).json();
    const res = await h.call('POST', `/api/customer/orders/${orderId}/drafts/${ad.id}/approve`, { cookie: priya });
    expect(res.json().orderStageKey).toBe('AFFIDAVIT_NOTARISED');
  });

  it('manual steps: a stale screen cannot skip, hold blocks, resume continues', async () => {
    expect((await lawyerPost('advance', { fromStageKey: 'DRAFT_APPROVED' })).json()).toMatchObject({ code: 'STAGE_CHANGED', stageKey: 'AFFIDAVIT_NOTARISED' });
    // each step needs its own work first
    expect((await lawyerPost('advance', { fromStageKey: 'AFFIDAVIT_NOTARISED' })).json().code).toBe('FILE_NEEDED');
    expect((await lawyerPost('advance', { fromStageKey: 'AFFIDAVIT_NOTARISED', confirmed: true })).json().code).toBe('FILE_NEEDED'); // a tick is not a paper
    await finishedFile(h, orderId, 'SIGNED_DOCUMENT');
    expect((await lawyerPost('advance', { fromStageKey: 'AFFIDAVIT_NOTARISED' })).json()).toEqual({ state: 'IN_PROGRESS', stageKey: 'NEWSPAPER_PUBLISHED' });

    expect((await lawyerPost('hold', { reason: 'Waiting for the newspaper' })).statusCode).toBe(400); // codes only, no free text
    expect((await lawyerPost('hold', { reason: 'WAITING_FOR_GOVERNMENT' })).json().state).toBe('ON_HOLD');
    expect((await lawyerPost('advance', { fromStageKey: 'NEWSPAPER_PUBLISHED' })).json().code).toBe('ORDER_NOT_ACTIVE');
    expect((await lawyerPost('resume')).json()).toEqual({ state: 'IN_PROGRESS', stageKey: 'NEWSPAPER_PUBLISHED' });
    expect(updatesFor(orderId).slice(-3)).toEqual(['STAGE_CHANGED', 'ON_HOLD', 'RESUMED']);
  });

  it('consent withdrawn: the lawyer can neither see nor move the case until it is given again', async () => {
    const privacy = (path: string, body?: object) => h.call('POST', `/api/customer/privacy/consents/processing${path}`, { cookie: priya, body });
    const get = (url: string) => h.call('GET', url, { cookie: lawyer.cookie });
    expect((await privacy('/withdraw')).statusCode).toBeLessThan(300);
    expect((await get(`/api/lawyer/orders/${orderId}`)).statusCode).toBe(404);
    expect((await lawyerPost('resume')).statusCode).toBe(404);
    expect((await lawyerPost('drafts', { kind: 'affidavit', body: 'x'.repeat(30) })).statusCode).toBe(404);
    expect((await get(`/api/lawyer/tasks/${taskId}`)).json()).toMatchObject({ consentWithdrawn: true, orderId: null, note: null });

    expect((await privacy('', { processing: true, noticeVersion: PRIVACY_NOTICE_VERSION, language: 'EN' })).statusCode).toBeLessThan(300);
    expect((await get(`/api/lawyer/tasks/${taskId}`)).json()).toMatchObject({ consentWithdrawn: false, orderId });
    expect((await lawyerPost('resume')).json()).toMatchObject({ state: 'IN_PROGRESS' });
  });

  it('the last step needs the balance paid, then the case completes', async () => {
    // the address: asked for when the step comes, shown to the lawyer only at that step
    const seen = async () => (await h.call('GET', `/api/lawyer/orders/${orderId}`, { cookie: lawyer.cookie })).json();
    expect(await seen()).not.toHaveProperty('delivery');
    expect(JSON.stringify(await seen())).not.toContain('9876543210');
    expect((await detail()).needsAddress).toBe(true);
    expect((await lawyerPost('advance', { fromStageKey: 'NEWSPAPER_PUBLISHED' })).json().code).toBe('FILE_NEEDED');
    await finishedFile(h, orderId, 'NEWSPAPER');
    expect((await lawyerPost('advance', { fromStageKey: 'NEWSPAPER_PUBLISHED' })).json().stageKey).toBe('ORIGINALS_COLLECTED');
    expect((await lawyerPost('advance', { fromStageKey: 'ORIGINALS_COLLECTED' })).json().code).toBe('COURIER_NEEDED');
    expect(updatesFor(orderId).at(-1)).toBe('ADDRESS_NEEDED');
    expect((await seen()).delivery).toBeNull();
    const address = { name: 'Priya Sharma', line1: '12 Mall Road, call 98765 43210', city: 'Lucknow', stateCode: 'UP', pincode: '226001' };
    const save = (cookie: string, body: object) => h.call('POST', `/api/customer/orders/${orderId}/delivery`, { cookie, body });
    expect((await save(other, address)).statusCode).toBe(404);
    expect((await save(priya, { ...address, pincode: '12' })).statusCode).toBe(400);
    expect((await save(priya, address)).json()).toEqual({ saved: true });
    expect(h.updates.at(-1)).toEqual([lawyer.id, 'CASE_NEEDS_YOU']);
    expect((await seen()).delivery).toEqual({ name: 'Priya Sharma', line1: '12 Mall Road, call [hidden]', city: 'Lucknow', stateCode: 'UP', pincode: '226001', mobile: '+919876543210' });
    const enc = (await h.db.order.findUniqueOrThrow({ where: { id: orderId }, select: { deliveryAddressEnc: true } })).deliveryAddressEnc!;
    expect(Buffer.from(enc).includes(Buffer.from('Mall Road'))).toBe(false);
    expect(JSON.stringify((await detail()).timeline)).not.toContain('Mall');
    // originals by courier: the customer sends them, the lawyer says they arrived
    const day = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const parcel = { carrier: 'DELHIVERY', trackingNo: 'dlv1234567890', sentOn: day };
    const send = (cookie: string, body: object) => h.call('POST', `/api/customer/orders/${orderId}/courier`, { cookie, body });
    expect((await send(other, parcel)).statusCode).toBe(404);
    for (const wrong of [{ trackingNo: '12' }, { carrier: 'PIGEON' }, { carrier: 'OTHER' }, { sentOn: '2099-01-01' }]) expect((await send(priya, { ...parcel, ...wrong })).statusCode).toBe(400);
    expect((await send(priya, parcel)).json().saved).toBe(true);
    expect(h.updates.at(-1)).toEqual([lawyer.id, 'CASE_NEEDS_YOU']);
    const [c1] = (await seen()).couriers;
    expect(c1).toMatchObject({ direction: 'FROM_CUSTOMER', carrierName: 'Delhivery', trackingNo: 'DLV1234567890', trackUrl: 'https://www.delhivery.com/track-v2/package/DLV1234567890', by: 'CUSTOMER', receivedAt: null });
    // sent again = corrected, still one parcel
    await send(priya, { ...parcel, carrier: 'OTHER', carrierName: 'Shree Maruti', trackingNo: 'SM-998877' });
    expect((await seen()).couriers).toEqual([expect.objectContaining({ id: c1.id, carrierName: 'Shree Maruti', trackingNo: 'SM-998877', trackUrl: null })]);
    expect((await h.call('POST', `/api/customer/orders/${orderId}/courier/${c1.id}/received`, { cookie: priya })).statusCode).toBe(404); // the receiver says so
    expect((await lawyerPost('advance', { fromStageKey: 'ORIGINALS_COLLECTED' })).json().code).toBe('NOT_ARRIVED_YET');
    expect((await send(priya, { carrier: 'HAND', sentOn: day })).statusCode).toBe(400); // only the lawyer records a hand-over
    expect((await lawyerPost(`courier/${c1.id}/received`)).json().received).toBe(true);
    expect((await lawyerPost(`courier/${c1.id}/received`)).json().code).toBe('ALREADY_RECEIVED');
    expect(JSON.stringify((await detail()).timeline)).not.toContain('SM-998877');

    expect((await lawyerPost('advance', { fromStageKey: 'ORIGINALS_COLLECTED' })).statusCode).toBe(200);
    expect((await send(priya, parcel)).json().code).toBe('NO_COURIER_NOW');
    expect((await lawyerPost('courier', parcel)).json().code).toBe('NO_COURIER_NOW');
    expect(JSON.stringify(await seen())).not.toMatch(/9876543210|Mall Road/);

    expect((await lawyerPost('advance', { fromStageKey: 'GAZETTE_SUBMITTED' })).json().code).toBe('FILE_NEEDED');
    await finishedFile(h, orderId, 'RECEIPT');
    await finishedFile(h, orderId, 'GAZETTE');
    for (const from of ['GAZETTE_SUBMITTED']) {
      expect((await lawyerPost('advance', { fromStageKey: from })).statusCode).toBe(200);
    }
    expect(await current()).toBe('GAZETTE_PUBLISHED');
    const due = (await lawyerPost('advance', { fromStageKey: 'GAZETTE_PUBLISHED' })).json();
    expect(due).toMatchObject({ code: 'BALANCE_DUE', duePaise: total - Math.ceil(total / 2) });

    expect((await detail()).payNow.balancePaise).toBe(due.duePaise);
    expect((await pay(orderId, 'BALANCE')).statusCode).toBe(200);
    expect((await lawyerPost('advance', { fromStageKey: 'GAZETTE_PUBLISHED' })).json()).toEqual({ state: 'COMPLETED', stageKey: 'GAZETTE_PUBLISHED' });

    // the lawyer's part is over: the fee waits for the admin, the customer's papers are closed to them
    expect(await h.db.lawyerTask.findUniqueOrThrow({ where: { id: taskId }, select: { status: true } })).toEqual({ status: 'SUBMITTED' });
    expect((await h.call('GET', `/api/lawyer/orders/${orderId}`, { cookie: lawyer.cookie })).statusCode).toBe(404);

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

describe('papers sent to the customer (Basic plan)', () => {
  it('the lawyer adds the courier, the customer is told and confirms, also after the case is closed', async () => {
    const o = (await h.call('POST', '/api/customer/orders', { cookie: priya, body: { serviceId: 'gazette', planCode: 'basic', caseType: 'adult', stateCode: 'UP', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } } })).json();
    await h.db.order.update({ where: { id: o.id }, data: { state: 'IN_PROGRESS', stageKey: 'FILE_DISPATCHED', stageIndex: 6, paidPaise: o.price.totalPaise } });
    await lawyer.give(o.id);
    const post = (path: string, body?: object) => h.call('POST', `/api/lawyer/orders/${o.id}/${path}`, { cookie: lawyer.cookie, body });
    const day = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    // no courier details, no closing
    expect((await post('advance', { fromStageKey: 'FILE_DISPATCHED' })).json().code).toBe('COURIER_NEEDED');
    expect((await detail(o.id)).state).toBe('IN_PROGRESS');
    const id = (await post('courier', { carrier: 'INDIA_POST', trackingNo: 'EU123456789IN', sentOn: day })).json().id;
    expect(updatesFor(o.id).at(-1)).toBe('COURIER_SENT');
    await post('courier', { carrier: 'INDIA_POST', trackingNo: 'EU123456789IN', sentOn: day }); // nothing new: no second message
    expect(updatesFor(o.id).filter((u) => u === 'COURIER_SENT')).toHaveLength(1);
    const own = await detail(o.id);
    expect(own.couriers).toEqual([expect.objectContaining({ id, direction: 'TO_CUSTOMER', carrierName: 'India Post (Speed Post)', trackingNo: 'EU123456789IN' })]);
    expect((await h.call('GET', `/api/admin/orders/${o.id}`, { cookie: admin.cookie })).json().couriers).toHaveLength(1);

    expect((await post('advance', { fromStageKey: 'FILE_DISPATCHED' })).json().state).toBe('COMPLETED');
    expect((await h.call('POST', `/api/customer/orders/${o.id}/courier/${id}/received`, { cookie: other })).statusCode).toBe(404);
    expect((await h.call('POST', `/api/customer/orders/${o.id}/courier/${id}/received`, { cookie: priya })).json().received).toBe(true);
    expect((await detail(o.id)).couriers[0].receivedAt).toBeTruthy();
  });
});

describe('every step a lawyer finishes by hand has a rule', () => {
  it('in all services: no step is left to "just press the button"', async () => {
    const { CATALOGUE } = await import('../src/catalogue/catalogue.data.js');
    const manual = CATALOGUE.flatMap((s) => (s.config as { stages: { key: string; needs?: string }[] }).stages.filter((x) => !x.needs).map((x) => `${s.id}:${x.key}`));
    expect(manual.length).toBeGreaterThan(25);
    expect(manual.filter((m) => !STEP_TASKS[m.split(':')[1]!])).toEqual([]);
    const nothing = { files: [], couriers: [], drafts: 0, confirmed: false };
    for (const m of manual) expect(stepMissing(m.split(':')[1]!, nothing), m).not.toBeNull();
  });

  it('a step without a paper needs the tick; papers given in person need no tracking number', async () => {
    const o = (await h.call('POST', '/api/customer/orders', { cookie: priya, body: { serviceId: 'gazette', planCode: 'basic', caseType: 'adult', stateCode: 'UP', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } } })).json();
    await h.db.order.update({ where: { id: o.id }, data: { serviceId: 'estamp', planId: null, state: 'IN_PROGRESS', stageKey: 'PRINTED', stageIndex: 2, paidPaise: o.price.totalPaise } });
    await lawyer.give(o.id);
    const post = async (path: string, body?: object) => (await h.call('POST', `/api/lawyer/orders/${o.id}/${path}`, { cookie: lawyer.cookie, body })).json();
    expect((await post('advance', { fromStageKey: 'PRINTED' })).code).toBe('CONFIRM_NEEDED');
    expect((await post('advance', { fromStageKey: 'PRINTED', confirmed: true })).stageKey).toBe('DISPATCHED');
    const day = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    await post('courier', { carrier: 'HAND', sentOn: day });
    expect(updatesFor(o.id).at(-1)).toBe('PAPERS_GIVEN');
    expect((await detail(o.id)).couriers).toEqual([expect.objectContaining({ carrierName: 'Given in person', trackingNo: null, trackUrl: null, receivedAt: expect.any(String) })]);
    expect((await post('advance', { fromStageKey: 'DISPATCHED' })).stageKey).toBe('DELIVERED');
    expect((await post('advance', { fromStageKey: 'DELIVERED' })).state).toBe('COMPLETED');
  });
});

describe('dispatched and delivered (e-Stamp paper)', () => {
  it('each step waits for its own proof: the courier details, then that the papers arrived', async () => {
    const o = (await h.call('POST', '/api/customer/orders', { cookie: priya, body: { serviceId: 'gazette', planCode: 'basic', caseType: 'adult', stateCode: 'UP', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } } })).json();
    // the same order as an e-Stamp one at "Dispatched"
    await h.db.order.update({ where: { id: o.id }, data: { serviceId: 'estamp', planId: null, state: 'IN_PROGRESS', stageKey: 'DISPATCHED', stageIndex: 3, paidPaise: o.price.totalPaise } });
    await lawyer.give(o.id);
    const post = async (path: string, body?: object) => (await h.call('POST', `/api/lawyer/orders/${o.id}/${path}`, { cookie: lawyer.cookie, body })).json();
    expect((await post('advance', { fromStageKey: 'DISPATCHED' })).code).toBe('COURIER_NEEDED');
    const day = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const { id } = await post('courier', { carrier: 'DTDC', trackingNo: 'D12345678', sentOn: day });
    expect(await post('advance', { fromStageKey: 'DISPATCHED' })).toEqual({ state: 'IN_PROGRESS', stageKey: 'DELIVERED' });
    expect((await post('advance', { fromStageKey: 'DELIVERED' })).code).toBe('NOT_ARRIVED_YET');
    expect((await h.call('POST', `/api/customer/orders/${o.id}/courier/${id}/received`, { cookie: priya })).statusCode).toBe(200);
    expect((await post('advance', { fromStageKey: 'DELIVERED' })).state).toBe('COMPLETED');
  });
});

describe('cancelling', () => {
  it('a customer can cancel an unpaid order, not a paid one', async () => {
    const unpaid = await newOrder();
    expect((await h.call('POST', `/api/customer/orders/${unpaid.id}/cancel`, { cookie: other })).statusCode).toBe(404);
    expect((await h.call('POST', `/api/customer/orders/${unpaid.id}/cancel`, { cookie: priya })).json()).toEqual({ state: 'CANCELLED' });
    expect((await h.call('POST', `/api/customer/orders/${orderId}/cancel`, { cookie: priya })).json().code).toBe('CANNOT_CANCEL');
  });

  it('the lawyer cancels a case with a reason; the refund is left to the admin', async () => {
    const paid = await newOrder();
    await pay(paid.id, 'FULL');
    const t = await lawyer.give(paid.id);
    // while a lawyer has it, the admin cannot cancel
    expect((await h.call('POST', `/api/admin/orders/${paid.id}/cancel`, { cookie: admin.cookie, body: { reason: 'OTHER' } })).json().code).toBe('CASE_WITH_LAWYER');
    const url = `/api/lawyer/orders/${paid.id}/cancel`;
    expect((await h.call('POST', url, { cookie: lawyer.cookie, body: { reason: 'because' } })).statusCode).toBe(400);
    expect((await h.call('POST', url, { cookie: lawyer.cookie, body: { reason: 'NOT_ELIGIBLE' } })).json()).toEqual({ state: 'CANCELLED' });
    expect((await h.call('POST', url, { cookie: lawyer.cookie, body: { reason: 'OTHER' } })).statusCode).toBe(404);
    expect(await h.db.lawyerTask.findUniqueOrThrow({ where: { id: t }, select: { status: true } })).toEqual({ status: 'SUBMITTED' });
    expect(await h.db.auditLog.count({ where: { action: 'ORDER_CANCELLED', entityId: paid.id, actorId: lawyer.id, actorRole: 'LAWYER' } })).toBe(1);
    // the admin sees the money to give back, and only the admin can refund it
    const due = (await h.call('GET', '/api/admin/orders?needs=refund', { cookie: admin.cookie })).json();
    expect(due.items.map((o: { id: string }) => o.id)).toEqual([paid.id]);
    const pid = (await h.db.payment.findFirstOrThrow({ where: { orderId: paid.id }, select: { id: true } })).id;
    expect((await h.call('POST', `/api/admin/payments/${pid}/refund`, { cookie: lawyer.cookie, body: { amountPaise: 100, reason: 'x y z' } })).statusCode).toBe(403);
  });

  it('the admin cancels a paid order nobody has and is told how much to refund', async () => {
    const paid = await newOrder();
    await pay(paid.id, 'FULL');
    const res = await h.call('POST', `/api/admin/orders/${paid.id}/cancel`, { cookie: admin.cookie, body: { reason: 'NOT_ELIGIBLE' } });
    expect(res.json()).toEqual({ state: 'CANCELLED', refundablePaise: paid.price.totalPaise });
    expect(updatesFor(paid.id).at(-1)).toBe('CANCELLED');
    expect((await h.call('POST', `/api/admin/orders/${paid.id}/cancel`, { cookie: admin.cookie, body: { reason: 'OTHER' } })).json().code).toBe('ORDER_CLOSED');
    expect((await h.call('POST', `/api/lawyer/orders/${paid.id}/advance`, { cookie: priya, body: { fromStageKey: 'PAID' } })).statusCode).toBe(403);
  });
});
