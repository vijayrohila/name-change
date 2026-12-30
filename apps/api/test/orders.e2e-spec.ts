/**
 * End-to-end: catalogue, placing orders, document upload (pre-signed form → check → save),
 * admin review, and the tracker moving by itself. Files go to MemoryStorage instead of S3.
 */
import { RetentionService } from '../src/privacy/retention.service.js';
import type { PresignedUpload } from '../src/storage/object-storage.js';
import { seedCatalogue } from '../src/catalogue/seed.js';
import { AAD } from '../src/core/crypto.service.js';
import { adminLogin, caseLawyer, customerLogin, startHarness, type Harness } from './harness.js';

let h: Harness;
let priya = ''; // customer cookie
let other = ''; // another customer
let admin = { cookie: '', id: '' };

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer\n%%EOF');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]);

const gazetteOrder = (over: Record<string, unknown> = {}) => ({
  serviceId: 'gazette',
  planCode: 'standard',
  caseType: 'marriage',
  stateCode: 'DL',
  answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' },
  ...over,
});

/** The whole browser flow for one file: ask for a form, upload to "S3", tell the API. */
async function upload(cookie: string, orderId: string, docTypeKey: string, file: Buffer, mimeType = 'image/jpeg', fileName = 'scan.jpg') {
  const intent = await h.call('POST', `/api/customer/orders/${orderId}/documents/upload-url`, {
    cookie,
    body: { docTypeKey, fileName, mimeType, sizeBytes: file.byteLength },
  });
  if (intent.statusCode !== 200) return intent;
  h.storage.browserUpload(intent.json().upload as PresignedUpload, file);
  return h.call('POST', `/api/customer/orders/${orderId}/documents`, { cookie, body: { uploadToken: intent.json().uploadToken } });
}

beforeAll(async () => {
  h = await startHarness(54_330);
  await seedCatalogue(h.db);
  priya = await customerLogin(h, '9876543210');
  other = await customerLogin(h, '9123456780');
  admin = await adminLogin(h);
});

afterAll(async () => {
  await h?.close();
});

describe('catalogue (public)', () => {
  it('lists the 10 services with a cache header, without login', async () => {
    const res = await h.call('GET', '/api/catalogue/services');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    const items = res.json().items;
    expect(items).toHaveLength(10);
    expect(items[0]).toMatchObject({ id: 'gazette', fromPricePaise: 399_900, gstBps: 1800 });
  });

  it('gives one service with its form, stages, checklist and plans', async () => {
    const g = (await h.call('GET', '/api/catalogue/services/gazette')).json();
    expect(g.caseTypes).toHaveLength(8);
    expect(g.plans.map((p: { code: string }) => p.code)).toEqual(['basic', 'standard', 'premium']);
    expect(g.plans[0].id).toBeUndefined();
    expect((await h.call('GET', '/api/catalogue/services/nope')).statusCode).toBe(404);
    expect((await h.call('GET', '/api/catalogue/services/..%2Fetc')).statusCode).toBe(400);
  });

  it('seeding again changes nothing', async () => {
    await seedCatalogue(h.db);
    expect(await h.db.service.count()).toBe(10);
    expect(await h.db.servicePlan.count()).toBe(3);
  });
});

describe('placing an order', () => {
  let orderId = '';

  it('needs a customer login', async () => {
    expect((await h.call('POST', '/api/customer/orders', { body: gazetteOrder() })).statusCode).toBe(401);
    expect((await h.call('POST', '/api/customer/orders', { cookie: admin.cookie, body: gazetteOrder() })).statusCode).toBe(403);
  });

  it('creates the order with the price worked out on the server', async () => {
    const res = await h.call('POST', '/api/customer/orders', { cookie: priya, body: gazetteOrder() });
    expect(res.statusCode).toBe(201);
    const o = res.json();
    orderId = o.id;
    expect(o.caseNo).toBe('NS-1001');
    expect(o.state).toBe('PAYMENT_PENDING');
    expect(o.price).toMatchObject({ servicePaise: 699_900, gstPaise: 125_982, govtFeePaise: null, totalPaise: 825_882 });
  });

  it('stores the form encrypted', async () => {
    const row = await h.db.order.findUniqueOrThrow({ where: { id: orderId }, select: { formDataEnc: true, totalPaise: true, stageKey: true } });
    expect(Buffer.from(row.formDataEnc).includes(Buffer.from('Priya'))).toBe(false);
    expect(h.crypto.decryptJson(row.formDataEnc, AAD.orderForm)).toEqual({ answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' }, units: 1 });
    expect(row).toMatchObject({ totalPaise: 825_882, stageKey: 'PAID' });
  });

  it('refuses a price, unknown fields, bad names and missing choices', async () => {
    const post = (body: unknown) => h.call('POST', '/api/customer/orders', { cookie: priya, body });
    expect((await post({ ...gazetteOrder(), totalPaise: 1 })).statusCode).toBe(400);
    expect((await post(gazetteOrder({ answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma', isPaid: 'yes' } }))).json().code).toBe('INVALID_ANSWERS');
    expect((await post(gazetteOrder({ answers: { oldName: 'Priya Kumari', newName: 'Priya 2' } }))).json().code).toBe('INVALID_ANSWERS');
    const same = (await post(gazetteOrder({ answers: { oldName: 'Priya Kumari', newName: 'priya kumari' } }))).json();
    expect(same.fields).toEqual([{ field: 'newName', message: 'Must be different' }]);
    expect(JSON.stringify(same)).not.toContain('priya');
    expect((await post(gazetteOrder({ planCode: undefined }))).json().code).toBe('PLAN_REQUIRED');
    expect((await post(gazetteOrder({ planCode: 'gold' }))).json().code).toBe('PLAN_REQUIRED');
    expect((await post(gazetteOrder({ caseType: 'pet' }))).json().code).toBe('CASE_TYPE_REQUIRED');
    expect((await post(gazetteOrder({ stateCode: 'XX' }))).statusCode).toBe(400);
  });

  it("asks for the guardian's consent in a minor's case and records it with the order", async () => {
    const post = (body: unknown) => h.call('POST', '/api/customer/orders', { cookie: priya, body });
    expect((await post(gazetteOrder({ caseType: 'minor' }))).json().code).toBe('GUARDIAN_CONSENT_REQUIRED');
    expect((await post(gazetteOrder({ guardianConsent: true }))).json().code).toBe('GUARDIAN_CONSENT_NOT_ALLOWED');
    const res = await post(gazetteOrder({ caseType: 'minor', guardianConsent: true, answers: { oldName: 'Aarav Kumar', newName: 'Aarav Sharma' } }));
    expect(res.statusCode).toBe(201);
    const consent = await h.db.consent.findFirstOrThrow({ where: { purpose: 'GUARDIAN' }, select: { orderId: true, ipEnc: true } });
    expect(consent.orderId).toBe(res.json().id);
    expect(consent.ipEnc).not.toBeNull();
  });

  it('prices e-stamp by quantity plus the stamp value, and needs an address', async () => {
    const body = { serviceId: 'estamp', stateCode: 'MH', answers: { stampValue: '100', firstParty: 'Ravi Patil', purpose: 'affidavit', quantity: '2' } };
    expect((await h.call('POST', '/api/customer/orders', { cookie: priya, body })).json().code).toBe('DELIVERY_REQUIRED');
    const delivery = { name: 'Ravi Patil', line1: '12 MG Road', city: 'Pune', stateCode: 'MH', pincode: '411001' };
    const res = await h.call('POST', '/api/customer/orders', { cookie: priya, body: { ...body, delivery } });
    expect(res.statusCode).toBe(201);
    expect(res.json().price).toMatchObject({ units: 2, servicePaise: 29_800, gstPaise: 5_364, govtFeePaise: 20_000, totalPaise: 55_164 });
    const row = await h.db.order.findUniqueOrThrow({ where: { id: res.json().id }, select: { deliveryAddressEnc: true } });
    expect(Buffer.from(row.deliveryAddressEnc!).includes(Buffer.from('MG Road'))).toBe(false);
  });

  it('shows the order to its owner only', async () => {
    const mine = await h.call('GET', `/api/customer/orders/${orderId}`, { cookie: priya });
    expect(mine.statusCode).toBe(200);
    const o = mine.json();
    expect(o.answers).toEqual({ oldName: 'Priya Kumari', newName: 'Priya Sharma' });
    expect(o.stages.map((s: { key: string }) => s.key)).not.toContain('FILE_DISPATCHED');
    expect(o.stages[0]).toMatchObject({ key: 'PAID', status: 'current' });
    expect(o.documents.map((d: { key: string; status: string }) => `${d.key}:${d.status}`)).toEqual([
      'id_proof_old_name:MISSING', 'photos:MISSING', 'address_proof:MISSING', 'marriage_certificate:MISSING', 'spouse_id:MISSING',
    ]);
    expect(o.timeline[0].type).toBe('ORDER_CREATED');

    expect((await h.call('GET', `/api/customer/orders/${orderId}`, { cookie: other })).statusCode).toBe(404);
    expect((await h.call('GET', '/api/customer/orders/not-a-uuid', { cookie: priya })).statusCode).toBe(400);
  });
});

describe('document upload', () => {
  let orderId = '';

  beforeAll(async () => {
    orderId = (await h.call('POST', '/api/customer/orders', { cookie: priya, body: gazetteOrder() })).json().id;
  });

  it('accepts a real JPEG, stores its hash and moves it out of incoming/', async () => {
    const res = await upload(priya, orderId, 'photos', JPEG, 'image/jpeg', 'Priya passport photo.jpg');
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ docTypeKey: 'photos', revision: 1, status: 'UNDER_REVIEW', mimeType: 'image/jpeg', sizeBytes: JPEG.byteLength });

    const doc = await h.db.document.findFirstOrThrow({ where: { orderId }, select: { s3Key: true, sha256: true, originalNameEnc: true } });
    expect(doc.s3Key).toMatch(new RegExp(`^docs/${orderId}/[0-9a-f-]{36}$`));
    expect(h.storage.objects.has(doc.s3Key)).toBe(true);
    expect([...h.storage.objects.keys()].some((k) => k.startsWith('incoming/'))).toBe(false);
    const { createHash } = await import('node:crypto');
    expect(Buffer.from(doc.sha256).equals(createHash('sha256').update(JPEG).digest())).toBe(true);
    expect(Buffer.from(doc.originalNameEnc).includes(Buffer.from('Priya'))).toBe(false);
    expect(h.crypto.decryptString(doc.originalNameEnc, AAD.documentName)).toBe('Priya passport photo.jpg');
  });

  it('refuses a file whose bytes are not what it claims, and deletes it', async () => {
    const exe = Buffer.from('MZ\x90\x00 this is a program');
    const res = await upload(priya, orderId, 'address_proof', exe, 'image/png', 'bill.png');
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('FILE_TYPE_NOT_ALLOWED');
    expect((await upload(priya, orderId, 'address_proof', PDF, 'image/jpeg')).json().code).toBe('FILE_TYPE_NOT_ALLOWED');
    expect([...h.storage.objects.keys()].some((k) => k.startsWith('incoming/'))).toBe(false);
  });

  it('refuses other types and sizes before handing out a form', async () => {
    const ask = (body: object) => h.call('POST', `/api/customer/orders/${orderId}/documents/upload-url`, { cookie: priya, body });
    expect((await ask({ docTypeKey: 'photos', fileName: 'a.svg', mimeType: 'image/svg+xml', sizeBytes: 10 })).statusCode).toBe(400);
    expect((await ask({ docTypeKey: 'photos', fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 5 * 1024 * 1024 + 1 })).statusCode).toBe(400);
    expect((await ask({ docTypeKey: 'divorce_decree', fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 10 })).json().code).toBe('UNKNOWN_DOCUMENT_TYPE');
  });

  it("keeps uploads tied to the customer and order they were made for", async () => {
    const intent = (await h.call('POST', `/api/customer/orders/${orderId}/documents/upload-url`, {
      cookie: priya,
      body: { docTypeKey: 'address_proof', fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: PDF.byteLength },
    })).json();
    h.storage.browserUpload(intent.upload, PDF);
    // another customer cannot finish it
    expect((await h.call('POST', `/api/customer/orders/${orderId}/documents`, { cookie: other, body: { uploadToken: intent.uploadToken } })).json().code).toBe('INVALID_UPLOAD_TOKEN');
    // a changed token is refused
    const bad = intent.uploadToken.slice(0, -4) + (intent.uploadToken.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    expect((await h.call('POST', `/api/customer/orders/${orderId}/documents`, { cookie: priya, body: { uploadToken: bad } })).json().code).toBe('INVALID_UPLOAD_TOKEN');
    // the owner finishes it once; sending it again finds nothing
    expect((await h.call('POST', `/api/customer/orders/${orderId}/documents`, { cookie: priya, body: { uploadToken: intent.uploadToken } })).statusCode).toBe(201);
    expect((await h.call('POST', `/api/customer/orders/${orderId}/documents`, { cookie: priya, body: { uploadToken: intent.uploadToken } })).json().code).toBe('UPLOAD_NOT_FOUND');
  });

  it('a new upload replaces one still waiting for review: the old file leaves S3 and the table', async () => {
    const before = await h.db.document.findFirstOrThrow({ where: { orderId, docTypeKey: 'photos' }, select: { id: true, s3Key: true } });
    expect(h.storage.objects.has(before.s3Key)).toBe(true);
    const res = await upload(priya, orderId, 'photos', PNG, 'image/png', 'better.png');
    expect(res.json().revision).toBe(2);
    const rows = await h.db.document.findMany({ where: { orderId, docTypeKey: 'photos' }, orderBy: { revision: 'asc' }, select: { status: true, s3Key: true } });
    expect(rows.map((r) => r.status)).toEqual(['UNDER_REVIEW']);
    expect(h.storage.objects.has(before.s3Key)).toBe(false);
    expect(h.storage.objects.has(rows[0]!.s3Key)).toBe(true);
    expect((await h.call('GET', `/api/customer/orders/${orderId}/documents/${before.id}/download`, { cookie: priya })).statusCode).toBe(404);
  });

  it('a refused new file leaves the old one untouched', async () => {
    const doc = await h.db.document.findFirstOrThrow({ where: { orderId, docTypeKey: 'photos' }, select: { id: true, s3Key: true } });
    expect((await upload(priya, orderId, 'photos', PDF, 'image/png')).statusCode).toBe(400);
    expect(await h.db.document.findUniqueOrThrow({ where: { id: doc.id }, select: { status: true } })).toEqual({ status: 'UNDER_REVIEW' });
    expect(h.storage.objects.has(doc.s3Key)).toBe(true);
  });

  it('S3 down while replacing: the customer is not bothered, the nightly run removes the old file', async () => {
    const old = await h.db.document.findFirstOrThrow({ where: { orderId, docTypeKey: 'photos' }, select: { id: true, s3Key: true } });
    const spy = vi.spyOn(h.storage, 'delete').mockImplementation(async (key) => {
      if (key === old.s3Key) throw new Error('S3 down');
      h.storage.objects.delete(key);
    });
    expect((await upload(priya, orderId, 'photos', PNG, 'image/png')).json().revision).toBe(3);
    spy.mockRestore();
    expect(h.storage.objects.has(old.s3Key)).toBe(true);
    // already hidden from everyone
    const o = (await h.call('GET', `/api/customer/orders/${orderId}`, { cookie: priya })).json();
    expect(o.documents.find((d: { key: string }) => d.key === 'photos').uploads).toHaveLength(1);
    await h.app.get(RetentionService).run();
    expect(h.storage.objects.has(old.s3Key)).toBe(false);
    expect(await h.db.document.count({ where: { id: old.id } })).toBe(0);
  });

  it('gives the owner a short download link with a name that holds no personal data', async () => {
    const detail = (await h.call('GET', `/api/customer/orders/${orderId}`, { cookie: priya })).json();
    const photo = detail.documents.find((d: { key: string }) => d.key === 'photos');
    expect(photo.status).toBe('UNDER_REVIEW');
    const docId = photo.uploads[0].id;
    const res = await h.call('GET', `/api/customer/orders/${orderId}/documents/${docId}/download`, { cookie: priya });
    expect(res.statusCode).toBe(200);
    expect(h.storage.downloads.at(-1)).toMatchObject({ fileName: expect.stringMatching(/^NS-10\d\d-photos-r3\.png$/), expiresSeconds: 300 });
    expect((await h.call('GET', `/api/customer/orders/${orderId}/documents/${docId}/download`, { cookie: other })).statusCode).toBe(404);
  });
});

describe('review and tracker', () => {
  let orderId = '';
  const docIds: Record<string, string> = {};
  let lawyer: Awaited<ReturnType<typeof caseLawyer>>;
  let otherLawyer: Awaited<ReturnType<typeof caseLawyer>>;

  const latestIds = async () => {
    const d = (await h.call('GET', `/api/customer/orders/${orderId}`, { cookie: priya })).json();
    for (const item of d.documents) if (item.uploads[0]) docIds[item.key] = item.uploads[0].id;
    return d;
  };

  beforeAll(async () => {
    orderId = (await h.call('POST', '/api/customer/orders', { cookie: priya, body: gazetteOrder({ caseType: 'adult' }) })).json().id;
    // Stand-in for the payment step (next phase): paid, now waiting for documents.
    await h.db.order.update({ where: { id: orderId }, data: { state: 'IN_PROGRESS', stageKey: 'DOCS_UPLOADED', stageIndex: 1 } });
    lawyer = await caseLawyer(h, admin.id);
    otherLawyer = await caseLawyer(h, admin.id, 'other.lawyer@law.example');
    await lawyer.give(orderId);
  });

  it('moves to "documents verified" stage by itself once every required document is in', async () => {
    await upload(priya, orderId, 'id_proof_old_name', PDF, 'application/pdf');
    await upload(priya, orderId, 'photos', JPEG);
    let o = (await h.call('GET', `/api/customer/orders/${orderId}`, { cookie: priya })).json();
    expect(o.stages.find((s: { status: string }) => s.status === 'current').key).toBe('DOCS_UPLOADED');
    await upload(priya, orderId, 'address_proof', PNG, 'image/png');
    o = await latestIds();
    expect(o.stages.find((s: { status: string }) => s.status === 'current').key).toBe('DOCS_VERIFIED');
    expect(o.timeline.at(-1)).toMatchObject({ type: 'STAGE_CHANGED', fromStage: 'DOCS_UPLOADED', toStage: 'DOCS_VERIFIED' });
  });

  it('the lawyer sees the case without contact details; other lawyers, the admin and the customer cannot act as them', async () => {
    const res = await h.call('GET', `/api/lawyer/orders/${orderId}`, { cookie: lawyer.cookie });
    expect(res.statusCode).toBe(200);
    const o = res.json();
    expect(o.documents.filter((d: { status: string }) => d.status === 'UNDER_REVIEW')).toHaveLength(3);
    expect(o.answers).toMatchObject({ oldName: expect.any(String), newName: expect.any(String) });
    for (const key of ['customer', 'delivery', 'price', 'payments', 'payNow']) expect(o).not.toHaveProperty(key);
    expect(JSON.stringify(o)).not.toMatch(/9876543210|fileName|@/);
    const doc = `/api/lawyer/orders/${orderId}/documents/${docIds['photos']}`;
    expect((await h.call('GET', `${doc}/download`, { cookie: lawyer.cookie })).statusCode).toBe(200);
    expect(await h.db.auditLog.count({ where: { action: 'DOCUMENT_VIEWED', actorRole: 'LAWYER', entityId: docIds['photos'] } })).toBe(1);
    for (const path of [`/api/lawyer/orders/${orderId}`, `${doc}/download`]) {
      expect((await h.call('GET', path, { cookie: otherLawyer.cookie })).statusCode).toBe(404);
      expect((await h.call('GET', path, { cookie: admin.cookie })).statusCode).toBe(403);
      expect((await h.call('GET', path, { cookie: priya })).statusCode).toBe(403);
    }
    expect((await h.call('POST', `${doc}/verify`, { cookie: otherLawyer.cookie })).statusCode).toBe(404);
    // the admin has no way to do the work
    for (const path of [`documents/${docIds['photos']}/verify`, `orders/${orderId}/advance`, `orders/${orderId}/hold`, `orders/${orderId}/drafts`]) {
      expect((await h.call('POST', `/api/admin/${path}`, { cookie: admin.cookie, body: {} })).statusCode).toBe(404);
    }
  });

  it('the customer deletes a file: gone from S3, the tracker goes back; only their own, never a verified one', async () => {
    const doc = await h.db.document.findFirstOrThrow({ where: { orderId, docTypeKey: 'address_proof' }, select: { id: true, s3Key: true } });
    const url = `/api/customer/orders/${orderId}/documents/${doc.id}`;
    expect((await h.call('DELETE', url, { cookie: other })).statusCode).toBe(404);
    expect((await h.call('DELETE', url, { cookie: admin.cookie })).statusCode).toBe(403);
    expect(h.storage.objects.has(doc.s3Key)).toBe(true);

    const res = await h.call('DELETE', url, { cookie: priya });
    expect(res.json()).toEqual({ deleted: true, orderStageKey: 'DOCS_UPLOADED' });
    expect(h.storage.objects.has(doc.s3Key)).toBe(false);
    expect(await h.db.document.count({ where: { id: doc.id } })).toBe(0);
    const o = (await h.call('GET', `/api/customer/orders/${orderId}`, { cookie: priya })).json();
    expect(o.documents.find((d: { key: string }) => d.key === 'address_proof')).toMatchObject({ status: 'MISSING', uploads: [] });
    expect(o.timeline.some((e: { type: string }) => e.type === 'DOCUMENT_DELETED')).toBe(true);
    // a lawyer with the old page open gets a clear answer
    expect((await h.call('POST', `/api/lawyer/orders/${orderId}/documents/${doc.id}/verify`, { cookie: lawyer.cookie })).json().code).toBe('DOCUMENT_NOT_FOUND');

    // deleting does not reset the count of uploads
    expect((await upload(priya, orderId, 'address_proof', PNG, 'image/png')).json().revision).toBe(2);
    await latestIds();
  });

  it('a rejection sends the order back to "upload", with the reason for the customer only', async () => {
    const res = await h.call('POST', `/api/lawyer/orders/${orderId}/documents/${docIds['photos']}/reject`, { cookie: lawyer.cookie, body: { reason: 'Face is not clear' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'REJECTED', orderStageKey: 'DOCS_UPLOADED' });

    const o = (await h.call('GET', `/api/customer/orders/${orderId}`, { cookie: priya })).json();
    const photo = o.documents.find((d: { key: string }) => d.key === 'photos');
    expect(photo).toMatchObject({ status: 'REJECTED', uploads: [{ rejectReason: 'Face is not clear' }] });
    expect(o.stages.find((s: { status: string }) => s.status === 'current').key).toBe('DOCS_UPLOADED');

    const audit = await h.db.auditLog.findFirstOrThrow({ where: { action: 'DOCUMENT_REJECTED' }, select: { metadata: true, actorId: true } });
    expect(audit.actorId).toBe(lawyer.id);
    expect(JSON.stringify(audit.metadata)).not.toContain('Face');
    expect((await h.call('POST', `/api/lawyer/orders/${orderId}/documents/${docIds['photos']}/verify`, { cookie: lawyer.cookie })).json().code).toBe('NOT_UNDER_REVIEW');
  });

  it('re-upload, then verifying everything moves the order on to the draft', async () => {
    await upload(priya, orderId, 'photos', JPEG);
    await latestIds();
    for (const key of ['id_proof_old_name', 'photos', 'address_proof']) {
      const res = await h.call('POST', `/api/lawyer/orders/${orderId}/documents/${docIds[key]}/verify`, { cookie: lawyer.cookie });
      expect(res.statusCode).toBe(200);
    }
    const o = (await h.call('GET', `/api/customer/orders/${orderId}`, { cookie: priya })).json();
    expect(o.stages.find((s: { status: string }) => s.status === 'current').key).toBe('DRAFT_APPROVED');
    expect(o.stages.filter((s: { status: string }) => s.status === 'done').map((s: { key: string }) => s.key)).toEqual(['PAID', 'DOCS_UPLOADED', 'DOCS_VERIFIED']);
    expect((await upload(priya, orderId, 'photos', JPEG)).json().code).toBe('DOCUMENT_ALREADY_VERIFIED');
    expect((await h.call('DELETE', `/api/customer/orders/${orderId}/documents/${docIds['photos']}`, { cookie: priya })).json().code).toBe('DOCUMENT_ALREADY_VERIFIED');
  });

  it('admin sees the full case with contact details, and every view is audited', async () => {
    const res = await h.call('GET', `/api/admin/orders/${orderId}`, { cookie: admin.cookie });
    expect(res.statusCode).toBe(200);
    expect(res.json().customer).toMatchObject({ mobile: '+919876543210' });
    expect(res.json().timeline.some((e: { actorRole?: string }) => e.actorRole === 'LAWYER')).toBe(true);
    await h.call('GET', `/api/admin/orders/${orderId}/documents/${docIds['photos']}/download`, { cookie: admin.cookie });
    expect(await h.db.auditLog.count({ where: { action: { in: ['ORDER_VIEWED', 'DOCUMENT_VIEWED'] }, actorId: admin.id } })).toBe(2);
  });

  it('admin order list: newest first, filter by state, keyset pages', async () => {
    const all = (await h.call('GET', '/api/admin/orders?limit=3', { cookie: admin.cookie })).json();
    expect(all.items).toHaveLength(3);
    const next = (await h.call('GET', `/api/admin/orders?limit=50&cursor=${all.nextCursor}`, { cookie: admin.cookie })).json();
    const total = await h.db.order.count();
    expect(all.items.length + next.items.length).toBe(total);
    const inProgress = (await h.call('GET', '/api/admin/orders?state=IN_PROGRESS', { cookie: admin.cookie })).json();
    expect(inProgress.items.map((i: { id: string }) => i.id)).toEqual([orderId]);
    expect((await h.call('GET', '/api/admin/orders?state=PAID', { cookie: admin.cookie })).statusCode).toBe(400);
    expect((await h.call('GET', '/api/admin/orders', { cookie: priya })).statusCode).toBe(403);
  });

  it('admin search: case number, or the exact mobile / email by blind index; counts per state', async () => {
    const ids = async (q: string) => {
      const r = await h.call('GET', `/api/admin/orders?q=${encodeURIComponent(q)}`, { cookie: admin.cookie });
      expect(r.statusCode).toBe(200);
      return r.json().items.map((i: { id: string }) => i.id) as string[];
    };
    const mine = await h.db.order.findMany({ where: { customer: { mobileBidx: h.crypto.blindIndex('mobile', '+919876543210') } }, select: { id: true, caseNumber: true } });
    expect(mine.length).toBeGreaterThan(0);
    // any way of writing the mobile number finds the same customer's orders, and only theirs
    for (const m of ['9876543210', '+91 98765 43210', '098765-43210']) expect((await ids(m)).sort()).toEqual(mine.map((o) => o.id).sort());
    expect(await ids(`NS-${mine[0]!.caseNumber}`)).toEqual([mine[0]!.id]);
    expect(await ids(`ns ${mine[0]!.caseNumber}`)).toEqual([mine[0]!.id]);
    expect(await ids('9999999999')).toEqual([]); // nobody
    expect(await ids('Priya')).toEqual([]); // no partial matching on personal data
    expect(await ids('ops@naamsaathi.com')).toEqual([]); // staff are not customers
    expect((await h.call('GET', `/api/admin/orders?q=${'x'.repeat(300)}`, { cookie: admin.cookie })).statusCode).toBe(400);
    const counts = (await h.call('GET', '/api/admin/order-counts', { cookie: admin.cookie })).json();
    expect(counts.all).toBe(await h.db.order.count());
    expect(counts.byState.IN_PROGRESS).toBe(await h.db.order.count({ where: { state: 'IN_PROGRESS' } }));
    expect((await h.call('GET', '/api/admin/order-counts', { cookie: priya })).statusCode).toBe(403);
  });

  it('admin dashboard: counts and sums from the database, 30 India-time days, no personal data', async () => {
    const res = await h.call('GET', '/api/admin/dashboard', { cookie: admin.cookie });
    expect(res.statusCode).toBe(200);
    const d = res.json();
    expect(d.today.inProgress).toBe(await h.db.order.count({ where: { state: 'IN_PROGRESS' } }));
    expect(d.today.paymentPending).toBe(await h.db.order.count({ where: { state: 'PAYMENT_PENDING' } }));
    const waiting = (await h.call('GET', '/api/admin/orders?needs=lawyer&limit=50', { cookie: admin.cookie })).json();
    expect(d.attention.ordersWithoutLawyer).toBe(waiting.items.length);
    expect(waiting.items.every((o: { state: string; lawyer: unknown }) => ['IN_PROGRESS', 'ON_HOLD'].includes(o.state) && o.lawyer === null)).toBe(true);
    const given = (await h.call('GET', `/api/admin/orders?limit=50`, { cookie: admin.cookie })).json().items.find((o: { id: string }) => o.id === orderId);
    expect(given.lawyer).toEqual({ name: 'Case Lawyer', status: 'ACCEPTED' });
    expect(d.days).toHaveLength(30);
    const todayIst = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    expect(d.days.at(-1).day).toBe(todayIst);
    // every order in these tests was made today, so the last day holds them all
    expect(d.days.at(-1).orders).toBe(await h.db.order.count());
    expect(d.today.newOrders).toBe(await h.db.order.count());
    expect(d.days.reduce((n: number, x: { orders: number }) => n + x.orders, 0)).toBe(await h.db.order.count());
    expect(d.recent.length).toBeLessThanOrEqual(5);
    expect(d.recent[0].caseNo).toMatch(/^NS-\d+$/);
    expect(JSON.stringify(d)).not.toMatch(/mobile|email|"name"|9876543210/i);
    expect((await h.call('GET', '/api/admin/dashboard', { cookie: priya })).statusCode).toBe(403);
    expect((await h.call('GET', '/api/admin/dashboard')).statusCode).toBe(401);
  });

  it('rate limits count per customer, so people sharing one IP do not block each other', async () => {
    const busy = await customerLogin(h, '9000011111');
    const busyOrder = (await h.call('POST', '/api/customer/orders', { cookie: busy, body: gazetteOrder() })).json().id;
    const ask = (cookie: string, id: string) =>
      h.call('POST', `/api/customer/orders/${id}/documents/upload-url`, { cookie, body: { docTypeKey: 'nope', fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 10 } });
    const codes: number[] = [];
    for (let i = 0; i < 31; i++) codes.push((await ask(busy, busyOrder)).statusCode);
    expect(codes.slice(0, 30).every((c) => c === 400)).toBe(true);
    expect(codes[30]).toBe(429);
    expect((await ask(priya, orderId)).statusCode).toBe(400); // same IP, different customer: not blocked
  });

  it('closed orders take no more documents', async () => {
    await h.db.order.update({ where: { id: orderId }, data: { state: 'COMPLETED' } });
    expect((await upload(priya, orderId, 'photos', JPEG)).json().code).toBe('ORDER_CLOSED');
  });
});

describe('upload safety: photo location removed, virus scan', () => {
  /** A JPEG whose EXIF holds Orientation=6 and a GPS latitude (offsets inside the TIFF block). */
  function gpsJpeg(): Buffer {
    const t = Buffer.alloc(120);
    t.write('II', 0, 'latin1');
    t.writeUInt16LE(42, 2); t.writeUInt32LE(8, 4); t.writeUInt16LE(2, 8);
    t.writeUInt16LE(0x0112, 10); t.writeUInt16LE(3, 12); t.writeUInt32LE(1, 14); t.writeUInt16LE(6, 18);
    t.writeUInt16LE(0x8825, 22); t.writeUInt16LE(4, 24); t.writeUInt32LE(1, 26); t.writeUInt32LE(38, 30);
    t.writeUInt16LE(1, 38);
    t.writeUInt16LE(0x0002, 40); t.writeUInt16LE(5, 42); t.writeUInt32LE(3, 44); t.writeUInt32LE(56, 48);
    for (let k = 0; k < 6; k++) t.writeUInt32LE(28 + k, 56 + k * 4);
    const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]);
    const head = Buffer.from([0xff, 0xe1, 0, 0]);
    head.writeUInt16BE(exif.length + 2, 2);
    const com = Buffer.concat([Buffer.from([0xff, 0xfe, 0, 15]), Buffer.from('home address!', 'latin1')]);
    return Buffer.concat([Buffer.from([0xff, 0xd8]), head, exif, com, Buffer.from([0xff, 0xda, 0, 4, 1, 2, 9, 9, 0xff, 0xd9])]);
  }

  it('stores the photo without its location or comment, hashed as stored', async () => {
    const customer = await customerLogin(h, '9555500077');
    const id = (await h.call('POST', '/api/customer/orders', { cookie: customer, body: gazetteOrder() })).json().id;
    const src = gpsJpeg();
    const res = await upload(customer, id, 'photos', src, 'image/jpeg', 'selfie.jpg');
    expect(res.statusCode).toBe(201);
    const doc = await h.db.document.findFirstOrThrow({ where: { orderId: id }, select: { s3Key: true, sha256: true, sizeBytes: true } });
    const stored = h.storage.objects.get(doc.s3Key)!;
    expect(stored.includes(Buffer.from('home address!'))).toBe(false);
    const tiff = stored.subarray(stored.indexOf('Exif\0\0', 0, 'latin1') + 6);
    expect(tiff.readUInt16LE(18)).toBe(6); // still upright
    expect(tiff.subarray(38, 80).every((b) => b === 0)).toBe(true); // no GPS
    expect(doc.sizeBytes).toBe(stored.length);
    const { createHash } = await import('node:crypto');
    expect(Buffer.from(doc.sha256).equals(createHash('sha256').update(stored).digest())).toBe(true);
    expect([...h.storage.objects.keys()].some((k) => k.startsWith('incoming/'))).toBe(false);
  });

  it('with clamd set: infected files are refused, and nothing is kept while the scanner is down', async () => {
    const { createServer } = await import('node:net');
    const { UploadFlow } = await import('../src/storage/upload-flow.js');
    const clamd = createServer((sock) => {
      let buf = Buffer.alloc(0);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d as Buffer]);
        if (buf.subarray(-4).readUInt32BE(0) === 0 && buf.length > 14) sock.end(buf.includes('EICAR') ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0');
      });
    });
    await new Promise<void>((r) => clamd.listen(0, '127.0.0.1', () => r()));
    const port = (clamd.address() as { port: number }).port;
    const O1 = '00000000-0000-4000-8000-0000000000a1';
    const U1 = '00000000-0000-4000-8000-0000000000b1';
    const flow = new UploadFlow(h.crypto, h.storage, { CLAMAV_HOST: '127.0.0.1', CLAMAV_PORT: port } as never);
    const send = async (bytes: Buffer, mimeType: 'application/pdf') => {
      const b = await flow.begin({ scope: 'doc', refId: O1, userId: U1, key: 'k', mimeType, fileName: 'f.pdf' });
      h.storage.browserUpload(b.upload, bytes);
      return flow.receive(flow.open(b.uploadToken, { scope: 'doc', refId: O1, userId: U1 }));
    };
    try {
      await expect(send(Buffer.from('%PDF-1.4 X5O EICAR-STANDARD-ANTIVIRUS-TEST'), 'application/pdf')).rejects.toMatchObject({ response: { code: 'FILE_INFECTED' } });
      expect((await send(PDF, 'application/pdf')).key).toMatch(new RegExp(`^docs/${O1}/`));
    } finally {
      await new Promise<void>((r) => clamd.close(() => r()));
    }
    await expect(send(PDF, 'application/pdf')).rejects.toMatchObject({ response: { code: 'SCAN_UNAVAILABLE' } });
    expect([...h.storage.objects.keys()].some((k) => k.startsWith('incoming/'))).toBe(false);
  });
});

describe('track my case (by case number)', () => {
  it('finds only the customer’s own case, in any common spelling of the number', async () => {
    const mine = (await h.call('POST', '/api/customer/orders', { cookie: other, body: gazetteOrder() })).json();
    const n = mine.caseNo.slice(3);
    for (const form of [mine.caseNo, `ns ${n}`, `ns-${n}`, n]) {
      const r = await h.call('GET', `/api/customer/orders/by-case/${encodeURIComponent(form)}`, { cookie: other });
      expect(r.json(), form).toEqual({ id: mine.id });
    }
    expect((await h.call('GET', `/api/customer/orders/by-case/${mine.caseNo}`, { cookie: priya })).statusCode).toBe(404); // someone else's
    expect((await h.call('GET', '/api/customer/orders/by-case/NS-0', { cookie: other })).statusCode).toBe(404);
    expect((await h.call('GET', '/api/customer/orders/by-case/drop%20table', { cookie: other })).statusCode).toBe(404);
    expect((await h.call('GET', `/api/customer/orders/by-case/${mine.caseNo}`)).statusCode).toBe(401);
  });
});
