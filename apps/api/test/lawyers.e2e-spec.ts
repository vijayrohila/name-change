/**
 * End-to-end: the admin adds lawyers, sends them work, reviews it and pays them; lawyers see only
 * their own tasks and never the customer's contact details.
 */
import { seedCatalogue } from '../src/catalogue/seed.js';
import { AAD, AAD_ROW } from '../src/core/crypto.service.js';
import type { PresignedUpload } from '../src/storage/object-storage.js';
import { adminLogin, cookiesOf, customerLogin, jar, staffLogin, startHarness, type Harness } from './harness.js';

let h: Harness;
let admin = { cookie: '', id: '' };
let priya = '';
let rakesh = { id: '', cookie: '' }; // DRAFT + NOTARY
let sunita = { id: '', cookie: '' }; // NEWS
let orderId = '';
let taskId = '';
const PASSWORD = 'first password 1234';
const SUNITA_OWN = 'sunita own secret 77'; // set by Sunita at her first login (below)
const PDF = Buffer.from('%PDF-1.7 notarised affidavit');

const adminCall = (method: 'GET' | 'POST', url: string, body?: object) => h.call(method, `/api/admin/${url}`, { cookie: admin.cookie, body });
const lawyerCall = (who: { cookie: string }, method: 'GET' | 'POST', url: string, body?: object) => h.call(method, `/api/lawyer/${url}`, { cookie: who.cookie, body });
const istToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

const rakeshBody = {
  email: 'rakesh@law.example',
  name: 'Rakesh Mehta',
  password: PASSWORD,
  city: 'Lucknow',
  barCouncilNo: 'UP/1234/2012',
  notaryRegNo: 'NOT-UP-5678',
  workTypes: ['DRAFT', 'NOTARY'],
  payoutPerTaskPaise: 30_000,
  bank: { holder: 'Rakesh Mehta', accountNumber: '123456789012', ifsc: 'sbin0001234' },
};

/** The browser's part: a signed form, the file to S3, then "it is there". */
async function submit(who: { cookie: string }, id: string, file: Buffer, kind = 'SIGNED_DOCUMENT', mimeType = 'application/pdf') {
  const intent = await lawyerCall(who, 'POST', `orders/${id}/files/upload-url`, { kind, fileName: 'work.pdf', mimeType, sizeBytes: file.length });
  if (intent.statusCode !== 200) return intent;
  h.storage.browserUpload(intent.json().upload as PresignedUpload, file);
  return lawyerCall(who, 'POST', `orders/${id}/files`, { uploadToken: intent.json().uploadToken });
}

beforeAll(async () => {
  h = await startHarness(54_334);
  await seedCatalogue(h.db);
  admin = await adminLogin(h);
  priya = await customerLogin(h, '9876543210');
  // A Gazette order at its last step.
  orderId = (await h.call('POST', '/api/customer/orders', {
    cookie: priya,
    body: { serviceId: 'gazette', planCode: 'standard', caseType: 'adult', stateCode: 'UP', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } },
  })).json().id;
  await h.db.order.update({ where: { id: orderId }, data: { state: 'IN_PROGRESS', stageKey: 'GAZETTE_PUBLISHED', stageIndex: 8 } });
  for (const c of await h.db.user.findMany({ where: { role: 'CUSTOMER' }, select: { id: true } })) {
    await h.db.user.update({ where: { id: c.id }, data: { emailEnc: h.crypto.encryptString('priya@example.com', AAD_ROW.userEmail(c.id)) } });
  }
});

afterAll(async () => {
  await h?.close();
});

describe('adding lawyers (admin only)', () => {
  it('creates a lawyer with an encrypted profile and bank details', async () => {
    const res = await adminCall('POST', 'lawyers', rakeshBody);
    expect(res.statusCode).toBe(201);
    rakesh.id = res.json().id;
    const p = await h.db.lawyerProfile.findUniqueOrThrow({ where: { userId: rakesh.id }, select: { bankDetailsEnc: true, verifiedById: true } });
    expect(p.verifiedById).toBe(admin.id);
    expect(Buffer.from(p.bankDetailsEnc!).includes(Buffer.from('123456789012'))).toBe(false);
    expect(h.crypto.decryptJson(p.bankDetailsEnc!, AAD_ROW.lawyerBank(rakesh.id))).toEqual({ holder: 'Rakesh Mehta', accountNumber: '123456789012', ifsc: 'SBIN0001234' });

    sunita.id = (await adminCall('POST', 'lawyers', { ...rakeshBody, email: 'sunita@law.example', name: 'Sunita Rao', barCouncilNo: 'UP/999/2015', notaryRegNo: undefined, workTypes: ['NEWS'], bank: undefined })).json().id;
    expect(sunita.id).toBeTruthy();
  });

  it('refuses notary work without a notary number, and duplicates', async () => {
    expect((await adminCall('POST', 'lawyers', { ...rakeshBody, email: 'x@law.example', barCouncilNo: 'UP/1/2020', notaryRegNo: undefined })).statusCode).toBe(400);
    expect((await adminCall('POST', 'lawyers', { ...rakeshBody, email: 'y@law.example', notaryRegNo: 'NOT-NEW-1' })).json().code).toBe('LAWYER_EXISTS');
    expect((await adminCall('POST', 'lawyers', { ...rakeshBody, barCouncilNo: 'UP/2/2020', notaryRegNo: 'NOT-NEW-2' })).json().code).toBe('EMAIL_TAKEN');
    expect((await h.call('POST', '/api/admin/lawyers', { cookie: priya, body: rakeshBody })).statusCode).toBe(403);
  });

  it('lists lawyers by work type with their open workload; bank details only on purpose, audited', async () => {
    const notary = (await adminCall('GET', 'lawyers?workType=NOTARY')).json();
    expect(notary.items).toEqual([expect.objectContaining({ id: rakesh.id, name: 'Rakesh Mehta', email: 'rakesh@law.example', city: 'Lucknow', openTasks: 0, status: 'ACTIVE' })]);
    expect(JSON.stringify(notary)).not.toContain('123456789012');
    expect((await adminCall('GET', 'lawyers?city=lucknow')).json().items).toHaveLength(2);
    // the admin's list loads up to 200 at once (its table search covers everyone); 201 is refused
    const all = (await adminCall('GET', 'lawyers?limit=200')).json();
    expect(all.items.find((l: { id: string }) => l.id === rakesh.id)).toMatchObject({ barCouncilNo: 'UP/1234/2012', notaryRegNo: 'NOT-UP-5678' });
    expect((await adminCall('GET', 'lawyers?limit=201')).statusCode).toBe(400);
    const d = (await adminCall('GET', `lawyers/${rakesh.id}`)).json();
    expect(d.bank.ifsc).toBe('SBIN0001234');
    expect(await h.db.auditLog.count({ where: { action: 'LAWYER_BANK_VIEWED' } })).toBe(1);
  });

  it('the admin edits a lawyer: encrypted, unique, audited by field name only', async () => {
    const { password: _p, ...profile } = rakeshBody;
    const edit = (body: object, id = rakesh.id) => h.call('PATCH', `/api/admin/lawyers/${id}`, { cookie: admin.cookie, body });
    const base = { ...profile, bank: { ...profile.bank, ifsc: 'SBIN0001234' } };

    expect((await edit(base)).json()).toEqual({ id: rakesh.id, changed: false });
    const res = await edit({ ...base, name: 'Rakesh K. Mehta', email: 'rakesh.mehta@law.example', city: 'Kanpur', payoutPerTaskPaise: 35_000, bank: { holder: 'Rakesh K. Mehta', accountNumber: '998877665544', ifsc: 'hdfc0000123' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().fields.sort()).toEqual(['bank', 'city', 'email', 'name', 'payoutPerTaskPaise']);

    // stored encrypted and bound to the row; the new email is found by its blind index
    const u = await h.db.user.findUniqueOrThrow({ where: { id: rakesh.id }, select: { nameEnc: true, emailEnc: true, emailBidx: true } });
    expect(h.crypto.decryptString(u.nameEnc!, AAD_ROW.userName(rakesh.id))).toBe('Rakesh K. Mehta');
    expect(h.crypto.decryptString(u.emailEnc!, AAD_ROW.userEmail(rakesh.id))).toBe('rakesh.mehta@law.example');
    expect(Buffer.from(u.emailBidx!).equals(Buffer.from(h.crypto.blindIndex('email', 'rakesh.mehta@law.example')))).toBe(true);
    const d = (await adminCall('GET', `lawyers/${rakesh.id}`)).json();
    expect(d).toMatchObject({ name: 'Rakesh K. Mehta', city: 'Kanpur', payoutPerTaskPaise: 35_000, bank: { accountNumber: '998877665544', ifsc: 'HDFC0000123' } });

    // the audit row names the fields, never the personal values
    const audit = await h.db.auditLog.findFirstOrThrow({ where: { action: 'LAWYER_UPDATED', entityId: rakesh.id }, select: { metadata: true, actorId: true } });
    expect(audit.actorId).toBe(admin.id);
    expect(audit.metadata).toMatchObject({ payoutPerTaskPaise: [30_000, 35_000] });
    expect(JSON.stringify(audit.metadata)).not.toMatch(/Kanpur|rakesh|998877665544|HDFC/i);

    // they log in with the new email
    expect((await staffLogin(h, 'rakesh.mehta@law.example', PASSWORD)).status).toBe(200);

    // refused: someone else's email or registration number, notary work without a notary number, unknown id, non-admin
    expect((await edit({ ...base, email: 'sunita@law.example' })).json().code).toBe('EMAIL_TAKEN');
    expect((await edit({ ...base, barCouncilNo: 'UP/999/2015' })).json().code).toBe('LAWYER_EXISTS');
    expect((await edit({ ...base, notaryRegNo: null })).statusCode).toBe(400);
    expect((await edit({ ...base, password: 'sneaky password 1' })).statusCode).toBe(400);
    expect((await edit(base, '01900000-0000-7000-8000-000000000000')).statusCode).toBe(404);
    expect((await h.call('PATCH', `/api/admin/lawyers/${rakesh.id}`, { cookie: priya, body: base })).statusCode).toBe(403);

    // back as it was, for the tests below; the bank can also be removed and added again
    expect((await edit({ ...base, bank: null })).json().fields).toContain('bank');
    expect((await adminCall('GET', `lawyers/${rakesh.id}`)).json().bank).toBeNull();
    expect((await edit(base)).statusCode).toBe(200);
    expect((await adminCall('GET', `lawyers/${rakesh.id}`)).json()).toMatchObject({ name: 'Rakesh Mehta', email: 'rakesh@law.example', city: 'Lucknow', payoutPerTaskPaise: 30_000 });
  });
});

describe('staff password', () => {
  it('a lawyer added by the admin must replace the first password before anything else', async () => {
    const first = await staffLogin(h, rakeshBody.email, PASSWORD);
    const blocked = await h.call('GET', '/api/lawyer/tasks', { cookie: first.cookie });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await h.call('GET', '/api/lawyer/me', { cookie: first.cookie })).json()).toMatchObject({ passwordChangeRequired: true });
    // a refreshed session still carries the mark
    const refreshed = await h.call('POST', '/api/auth/refresh', { cookie: first.refresh });
    expect((await h.call('GET', '/api/lawyer/tasks', { cookie: jar({ ns_at: cookiesOf(refreshed).ns_at! }) })).statusCode).toBe(403);

    const second = await staffLogin(h, rakeshBody.email, PASSWORD);
    expect((await h.call('POST', '/api/staff/password', { cookie: second.cookie, body: { currentPassword: 'wrong one here', newPassword: 'a brand new secret 99' } })).json().code).toBe('WRONG_PASSWORD');
    expect((await h.call('POST', '/api/staff/password', { cookie: second.cookie, body: { currentPassword: PASSWORD, newPassword: 'short' } })).statusCode).toBe(400);
    expect((await h.call('POST', '/api/staff/password', { cookie: second.cookie, body: { currentPassword: PASSWORD, newPassword: PASSWORD } })).statusCode).toBe(400);
    const ok = await h.call('POST', '/api/staff/password', { cookie: second.cookie, body: { currentPassword: PASSWORD, newPassword: 'a brand new secret 99' } });
    expect(ok.json()).toEqual({ changed: true });
    // a fresh session comes back with the answer; every earlier one has ended
    const fresh = jar({ ns_at: cookiesOf(ok).ns_at! });
    expect((await h.call('GET', '/api/lawyer/tasks', { cookie: fresh })).statusCode).toBe(200);
    expect((await h.call('GET', '/api/lawyer/me', { cookie: fresh })).json()).toMatchObject({ passwordChangeRequired: false });
    expect((await h.call('POST', '/api/auth/refresh', { cookie: second.refresh })).statusCode).toBe(401);
    expect((await h.call('POST', '/api/auth/refresh', { cookie: jar({ ns_rt: cookiesOf(refreshed).ns_rt! }) })).statusCode).toBe(401);
    expect((await staffLogin(h, rakeshBody.email, PASSWORD)).status).toBe(401);
    expect(await h.db.user.findUniqueOrThrow({ where: { id: rakesh.id }, select: { passwordChangeRequired: true } })).toEqual({ passwordChangeRequired: false });
    rakesh.cookie = (await staffLogin(h, rakeshBody.email, 'a brand new secret 99')).cookie;
    expect((await h.call('GET', '/api/lawyer/tasks', { cookie: rakesh.cookie })).statusCode).toBe(200);

    const s1 = await staffLogin(h, 'sunita@law.example', PASSWORD);
    sunita.cookie = jar({ ns_at: cookiesOf(await h.call('POST', '/api/staff/password', { cookie: s1.cookie, body: { currentPassword: PASSWORD, newPassword: SUNITA_OWN } })).ns_at! });
    expect((await h.call('GET', '/api/lawyer/tasks', { cookie: sunita.cookie })).statusCode).toBe(200);
  });

  it('an admin who chose their own password (setup script) is not asked', async () => {
    expect((await h.call('GET', '/api/admin/me', { cookie: admin.cookie })).json()).toMatchObject({ role: 'ADMIN', passwordChangeRequired: false });
  });
});

describe('giving an order to a lawyer', () => {
  const give = (over: object = {}) => ({ lawyerId: rakesh.id, costs: 'SEPARATE', dueAt: inDays(2), note: 'The customer will sign at your office.', ...over });

  it('never lets a contact detail into the note', async () => {
    for (const note of ['Call the customer on 98765 43210 to fix a time.', 'Send the copy to priya@example.com when done.']) {
      expect((await adminCall('POST', `orders/${orderId}/tasks`, give({ note }))).statusCode).toBe(400);
    }
  });

  it('one lawyer per order, at their rate or an agreed fee; the lawyer is told, the customer is not', async () => {
    expect((await adminCall('POST', `orders/${orderId}/tasks`, give({ dueAt: inDays(-1) }))).json().code).toBe('DUE_IN_PAST');
    expect((await adminCall('POST', `orders/${orderId}/tasks`, give({ costs: undefined }))).statusCode).toBe(400); // must be said
    const res = await adminCall('POST', `orders/${orderId}/tasks`, give());
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ workType: 'CASE', status: 'NEW', payoutPaise: 30_000 });
    taskId = res.json().id;
    expect((await adminCall('POST', `orders/${orderId}/tasks`, give({ lawyerId: sunita.id }))).json().code).toBe('TASK_ALREADY_OPEN');
    expect(h.updates.at(-1)).toEqual([rakesh.id, 'TASK_ASSIGNED']);
    const customerView = (await h.call('GET', `/api/customer/orders/${orderId}`, { cookie: priya })).json();
    expect(customerView.timeline.map((e: { type: string }) => e.type)).not.toContain('TASK_ASSIGNED');
  });

  it('the lawyer sees only their own offer, and the customer\'s papers only after accepting', async () => {
    const list = (await lawyerCall(rakesh, 'GET', 'tasks')).json();
    expect(list.items).toEqual([expect.objectContaining({ id: taskId, caseNo: expect.stringMatching(/^NS-\d+$/), status: 'NEW', payoutPaise: 30_000 })]);
    const offer = (await lawyerCall(rakesh, 'GET', `tasks/${taskId}`)).json();
    expect(offer).toMatchObject({ status: 'NEW', orderId: null, note: 'The customer will sign at your office.', plan: 'Standard', payoutPaise: 30_000, costs: 'SEPARATE' });
    // everything the lawyer decides on: each step, what they write, which papers they check
    expect(offer.offer.steps).toHaveLength(9);
    expect(offer.offer.steps.find((s: { key: string }) => s.key === 'DRAFT_APPROVED')).toMatchObject({ needs: 'approval', drafts: ['Affidavit', 'Newspaper ad text'] });
    expect(offer.offer.steps.at(-1).status).toBe('current');
    expect(offer.offer.documents.map((d: { status: string }) => d.status)).toEqual(['MISSING', 'MISSING', 'MISSING']);
    expect((await lawyerCall(rakesh, 'GET', `orders/${orderId}`)).statusCode).toBe(404);
    expect(JSON.stringify([list, offer])).not.toMatch(/9876543210|priya@example\.com|Priya/);

    expect((await lawyerCall(sunita, 'GET', `tasks/${taskId}`)).statusCode).toBe(404);
    expect((await lawyerCall(sunita, 'GET', 'tasks')).json().items).toEqual([]);
    expect((await h.call('GET', '/api/lawyer/tasks', { cookie: priya })).statusCode).toBe(403);
    expect((await h.call('GET', '/api/admin/lawyers', { cookie: rakesh.cookie })).statusCode).toBe(403);

    const seen = async () => (await h.call('GET', `/api/customer/orders/${orderId}`, { cookie: priya })).json();
    expect((await seen()).lawyerName).toBeNull(); // only offered so far
    expect((await lawyerCall(rakesh, 'POST', `tasks/${taskId}/accept`)).json()).toEqual({ id: taskId, status: 'ACCEPTED' });
    const mine = await seen();
    expect(mine.lawyerName).toBe('Rakesh Mehta');
    expect(mine.timeline.at(-1).type).toBe('LAWYER_ACCEPTED');
    expect(JSON.stringify(mine)).not.toMatch(/rakesh@|UP\/1234/); // the name only
    expect((await lawyerCall(rakesh, 'POST', `tasks/${taskId}/accept`)).json().code).toBe('TASK_STATE_CHANGED');
    expect((await lawyerCall(rakesh, 'GET', `tasks/${taskId}`)).json().orderId).toBe(orderId);
    const o = (await lawyerCall(rakesh, 'GET', `orders/${orderId}`)).json();
    expect(o.answers.oldName).toBe('Priya Kumari');
    expect(JSON.stringify(o)).not.toMatch(/9876543210|priya@example\.com/);
    expect((await lawyerCall(sunita, 'GET', `orders/${orderId}`)).statusCode).toBe(404);
  });

  it('taking the case back ends the lawyer\'s access at once; a decline frees it too', async () => {
    expect((await adminCall('POST', `tasks/${taskId}/cancel`)).json().status).toBe('CANCELLED');
    expect(h.updates.at(-1)).toEqual([rakesh.id, 'TASK_CANCELLED']);
    expect((await h.call('GET', `/api/customer/orders/${orderId}`, { cookie: priya })).json().lawyerName).toBeNull();
    expect((await lawyerCall(rakesh, 'GET', `orders/${orderId}`)).statusCode).toBe(404);
    expect((await lawyerCall(rakesh, 'POST', `orders/${orderId}/hold`, { reason: 'OTHER' })).statusCode).toBe(404);

    const t = (await adminCall('POST', `orders/${orderId}/tasks`, give({ lawyerId: sunita.id }))).json();
    expect((await lawyerCall(sunita, 'POST', `tasks/${t.id}/decline`, { reason: 'TOO_BUSY' })).json().status).toBe('DECLINED');
    expect((await lawyerCall(sunita, 'GET', `tasks/${t.id}`)).json()).toMatchObject({ status: 'DECLINED', note: null, orderId: null });

    taskId = (await adminCall('POST', `orders/${orderId}/tasks`, give({ payoutPaise: 45_000 }))).json().id;
    await lawyerCall(rakesh, 'POST', `tasks/${taskId}/accept`);
    const tasks = (await adminCall('GET', `orders/${orderId}/tasks`)).json();
    expect(tasks.map((x: { status: string }) => x.status)).toEqual(['CANCELLED', 'DECLINED', 'ACCEPTED']);
    expect(tasks[2].lawyer).toMatchObject({ name: 'Rakesh Mehta' });
  });

  it('finished papers: the customer downloads them; a new or deleted one leaves S3 at once', async () => {
    const files = async (cookie = priya) => (await h.call('GET', `/api/customer/orders/${orderId}`, { cookie })).json().files;
    const key = async (id: string) => (await h.db.orderFile.findUniqueOrThrow({ where: { id }, select: { s3Key: true } })).s3Key;
    expect((await submit(rakesh, orderId, Buffer.from('MZ not a pdf'))).json().code).toBe('FILE_TYPE_NOT_ALLOWED');
    expect((await submit(rakesh, orderId, PDF, 'PASSPORT')).statusCode).toBe(400);
    expect((await submit(sunita, orderId, PDF)).statusCode).toBe(404);
    const first = (await submit(rakesh, orderId, PDF)).json();
    expect(first.kind).toBe('SIGNED_DOCUMENT');
    expect(h.updates.at(-1)).toEqual([orderId, 'FILE_READY']);
    const firstKey = await key(first.id);
    expect(await files()).toEqual([expect.objectContaining({ id: first.id, kind: 'SIGNED_DOCUMENT', label: expect.objectContaining({ en: 'Notarised or stamped document' }) })]);

    const news = (await submit(rakesh, orderId, PDF, 'NEWSPAPER')).json();
    const second = (await submit(rakesh, orderId, Buffer.concat([PDF, Buffer.from(' v2')]))).json();
    expect(h.storage.objects.has(firstKey)).toBe(false);
    expect((await files()).map((f: { id: string }) => f.id)).toEqual([news.id, second.id]);

    // customer: own order only; admin: audited; another lawyer: no
    const at = (who: string, id: string) => `/api/${who}/orders/${orderId}/files/${id}/download`;
    expect((await h.call('GET', at('customer', second.id), { cookie: priya })).statusCode).toBe(200);
    expect(h.storage.downloads.at(-1)).toMatchObject({ fileName: expect.stringMatching(/^NS-\d+-signed_document\.pdf$/), expiresSeconds: 300 });
    const stranger = await customerLogin(h, '9123456780');
    expect((await h.call('GET', at('customer', second.id), { cookie: stranger })).statusCode).toBe(404);
    expect((await h.call('GET', at('customer', first.id), { cookie: priya })).statusCode).toBe(404);
    expect((await h.call('GET', at('admin', second.id), { cookie: admin.cookie })).statusCode).toBe(200);
    expect((await h.call('GET', at('lawyer', second.id), { cookie: sunita.cookie })).statusCode).toBe(404);
    expect(await h.db.auditLog.count({ where: { action: 'FILE_VIEWED', actorRole: 'ADMIN' } })).toBe(1);

    const newsKey = await key(news.id);
    expect((await h.call('DELETE', `/api/lawyer/orders/${orderId}/files/${news.id}`, { cookie: rakesh.cookie })).json()).toEqual({ deleted: true });
    expect(h.storage.objects.has(newsKey)).toBe(false);
    expect(await files()).toHaveLength(1);
  });

  it('the fee is approved by the admin, only after the lawyer has finished the order', async () => {
    expect((await adminCall('POST', `tasks/${taskId}/approve`)).json().code).toBe('TASK_STATE_CHANGED');
    const o = await h.db.order.findUniqueOrThrow({ where: { id: orderId }, select: { totalPaise: true } });
    await h.db.order.update({ where: { id: orderId }, data: { paidPaise: o.totalPaise } });
    expect((await lawyerCall(rakesh, 'POST', `orders/${orderId}/advance`, { fromStageKey: 'GAZETTE_PUBLISHED' })).json().code).toBe('FILE_NEEDED');
    expect((await submit(rakesh, orderId, PDF, 'GAZETTE')).statusCode).toBe(201);
    expect((await lawyerCall(rakesh, 'POST', `orders/${orderId}/advance`, { fromStageKey: 'GAZETTE_PUBLISHED' })).json().state).toBe('COMPLETED');
    expect((await submit(rakesh, orderId, PDF)).statusCode).toBe(404); // closed for the lawyer
    // the customer keeps the paper for 90 days
    const kept = await h.db.orderFile.findFirstOrThrow({ where: { orderId }, select: { id: true, deleteAfter: true } });
    expect((kept.deleteAfter!.getTime() - Date.now()) / 86_400_000).toBeCloseTo(90, 1);
    expect((await h.call('GET', `/api/customer/orders/${orderId}/files/${kept.id}/download`, { cookie: priya })).statusCode).toBe(200);
    expect((await adminCall('GET', 'dashboard')).json().attention.lawyerFeesToApprove).toBe(1);
    expect((await adminCall('GET', 'orders?needs=fee')).json().items.map((x: { id: string }) => x.id)).toEqual([orderId]);
    expect((await adminCall('POST', `tasks/${taskId}/approve`)).json().status).toBe('APPROVED');
    expect((await adminCall('POST', `tasks/${taskId}/approve`)).json().code).toBe('TASK_STATE_CHANGED');
    // an order still open for the test below
    orderId = (await h.call('POST', '/api/customer/orders', { cookie: priya, body: { serviceId: 'gazette', planCode: 'standard', caseType: 'adult', stateCode: 'UP', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } } })).json().id;
    expect((await adminCall('POST', `orders/${orderId}/tasks`, give())).json().code).toBe('ORDER_NOT_ACTIVE'); // not paid yet
    await h.db.order.update({ where: { id: orderId }, data: { state: 'IN_PROGRESS', stageKey: 'DOCS_UPLOADED', stageIndex: 1 } });
  });
});

describe('payouts', () => {
  it('the overview shows only my own cases and earnings, no customer details', async () => {
    const mine = (await lawyerCall(rakesh, 'GET', 'overview')).json();
    const db = await h.db.lawyerTask.groupBy({ by: ['status'], where: { lawyerId: rakesh.id }, _count: { _all: true } });
    const n = (s: string) => db.find((r) => r.status === s)?._count._all ?? 0;
    expect(mine.counts).toEqual({ toAccept: n('NEW'), inWork: n('ACCEPTED'), withTeam: n('SUBMITTED'), approved: n('APPROVED') });
    expect(mine.counts.approved).toBeGreaterThan(0);
    expect(mine.days).toHaveLength(30);
    const approvedPaise = (await h.db.lawyerTask.aggregate({ where: { lawyerId: rakesh.id, status: 'APPROVED' }, _sum: { payoutPaise: true } }))._sum.payoutPaise;
    expect(mine.days.at(-1)).toEqual({ day: istToday(), earnedPaise: approvedPaise });
    expect(mine.earnings.approvedNotInPayoutPaise).toBe(approvedPaise);
    expect(JSON.stringify(mine)).not.toMatch(/mobile|email|9876543210|priya/i);
    // another lawyer sees none of Rakesh's work
    const hers = (await lawyerCall(sunita, 'GET', 'overview')).json();
    expect(hers.next.map((t: { id: string }) => t.id)).not.toContain(taskId);
    expect(hers.days.at(-1).earnedPaise).toBe(0);
    expect((await h.call('GET', '/api/lawyer/overview', { cookie: admin.cookie })).statusCode).toBe(403);
  });

  it('collects approved, unpaid work of the period, once', async () => {
    expect((await lawyerCall(rakesh, 'GET', 'earnings')).json()).toEqual({ approvedNotInPayoutPaise: 45_000, approvedNotInPayoutTasks: 1, payoutPendingPaise: 0, paidPaise: 0 });
    const day = istToday();
    const p = await adminCall('POST', 'payouts', { lawyerId: rakesh.id, periodStart: day, periodEnd: day });
    expect(p.json()).toMatchObject({ amountPaise: 45_000, status: 'PENDING', tasks: 1 });
    expect((await adminCall('POST', 'payouts', { lawyerId: rakesh.id, periodStart: day, periodEnd: day })).json().code).toBe('NOTHING_TO_PAY');
    expect((await adminCall('POST', 'payouts', { lawyerId: sunita.id, periodStart: day, periodEnd: day })).json().code).toBe('NOTHING_TO_PAY');
    expect((await adminCall('POST', 'payouts', { lawyerId: rakesh.id, periodStart: day, periodEnd: '2020-01-01' })).statusCode).toBe(400);
    expect((await lawyerCall(rakesh, 'GET', 'earnings')).json()).toMatchObject({ approvedNotInPayoutPaise: 0, payoutPendingPaise: 45_000 });

    expect((await adminCall('POST', `payouts/${p.json().id}/paid`, { referenceNo: 'UTR-SBIN-0001' })).json().status).toBe('PAID');
    expect((await adminCall('POST', `payouts/${p.json().id}/paid`, { referenceNo: 'UTR-SBIN-0001' })).json().code).toBe('ALREADY_PAID');
    expect(h.updates.at(-1)).toEqual([rakesh.id, 'PAYOUT_PAID']);
    expect((await lawyerCall(rakesh, 'GET', 'payouts')).json().items).toEqual([expect.objectContaining({ amountPaise: 45_000, status: 'PAID', referenceNo: 'UTR-SBIN-0001', tasks: 1 })]);
    expect((await lawyerCall(sunita, 'GET', 'payouts')).json().items).toEqual([]);
    expect((await adminCall('GET', 'payouts?status=PAID')).json().items[0].lawyer.name).toBe('Rakesh Mehta');
  });
});

describe('switching a lawyer off', () => {
  it('ends their access and they can no longer get work', async () => {
    const before = await staffLogin(h, 'sunita@law.example', SUNITA_OWN);
    expect(before.status).toBe(200); // a real session, so the refresh below proves something
    expect((await adminCall('POST', `lawyers/${sunita.id}/deactivate`)).json().status).toBe('INACTIVE');
    expect((await h.call('POST', '/api/auth/refresh', { cookie: before.refresh })).statusCode).toBe(401);
    expect((await staffLogin(h, 'sunita@law.example', SUNITA_OWN)).status).toBe(401);
    const res = await adminCall('POST', `orders/${orderId}/tasks`, { lawyerId: sunita.id, dueAt: inDays(3), costs: 'INCLUDED' });
    expect(res.json().code).toBe('LAWYER_NOT_FOUND');
    // the list filters by status
    const ids = async (status: string) => (await adminCall('GET', `lawyers?status=${status}`)).json().items.map((l: { id: string }) => l.id);
    expect(await ids('INACTIVE')).toEqual([sunita.id]);
    const counts = (await adminCall('GET', 'lawyer-counts')).json();
    expect(counts.INACTIVE).toBe(1);
    expect(counts.ACTIVE).toBe(await h.db.user.count({ where: { role: 'LAWYER', status: 'ACTIVE' } }));
    expect(await ids('ACTIVE')).not.toContain(sunita.id);
    expect((await adminCall('GET', 'lawyers?status=LOCKED')).statusCode).toBe(400);
    expect((await adminCall('POST', `lawyers/${sunita.id}/activate`)).json().status).toBe('ACTIVE');
    expect(await ids('INACTIVE')).toEqual([]);
  });

  it('the admin resets a forgotten password: sessions end, the lawyer must set their own, an email says so', async () => {
    // staff logins are limited to 10 per 10 minutes per address: this test logs in from its own
    const IP = '198.51.100.7';
    const before = await staffLogin(h, 'sunita@law.example', SUNITA_OWN, IP);
    expect(before.status).toBe(200);
    const emailBidx = h.crypto.blindIndex('email', 'sunita@law.example');
    await h.db.staffLoginFailure.create({ data: { emailBidx, ipBidx: h.crypto.blindIndex('ip', '203.0.113.9') } });
    const reset = (body: object, id = sunita.id, cookie = admin.cookie) => h.call('POST', `/api/admin/lawyers/${id}/password`, { cookie, body });

    expect((await reset({ password: 'short' })).statusCode).toBe(400);
    expect((await reset({ password: 'temp pass 2026' }, '01900000-0000-7000-8000-000000000000')).statusCode).toBe(404);
    expect((await reset({ password: 'temp pass 2026' }, sunita.id, priya)).statusCode).toBe(403);
    expect((await reset({ password: 'temp pass 2026', extra: 1 })).statusCode).toBe(400);

    const res = await reset({ password: 'temp pass 2026' });
    expect(res.json()).toEqual({ id: sunita.id, passwordChangeRequired: true });
    const views = await h.db.auditLog.count({ where: { action: 'LAWYER_BANK_VIEWED' } });
    expect((await adminCall('GET', `lawyers/${sunita.id}/summary`)).json()).toEqual({ id: sunita.id, name: 'Sunita Rao', email: 'sunita@law.example', status: 'ACTIVE' });
    expect(await h.db.auditLog.count({ where: { action: 'LAWYER_BANK_VIEWED' } })).toBe(views); // not a bank view
    expect((await h.call('GET', `/api/admin/lawyers/${sunita.id}/summary`, { cookie: priya })).statusCode).toBe(403);
    // every session ended; failed-login counts for the email cleared
    expect((await h.call('POST', '/api/auth/refresh', { cookie: before.refresh })).statusCode).toBe(401);
    expect(await h.db.session.count({ where: { userId: sunita.id, revokedAt: null } })).toBe(0);
    expect(await h.db.staffLoginFailure.count({ where: { emailBidx } })).toBe(0);
    // the old password no longer works; the temporary one does, but only to set an own password
    expect((await staffLogin(h, 'sunita@law.example', SUNITA_OWN, IP)).status).toBe(401);
    const temp = await staffLogin(h, 'sunita@law.example', 'temp pass 2026', IP);
    expect(temp.status).toBe(200);
    expect((await lawyerCall(temp, 'GET', 'tasks')).json().code).toBe('PASSWORD_CHANGE_REQUIRED');
    // the lawyer is told by email (never the password itself), and it is audited
    expect(h.updates).toContainEqual([sunita.id, 'PASSWORD_RESET']);
    expect(JSON.stringify(h.updates)).not.toContain('temp pass 2026');
    expect(await h.db.auditLog.count({ where: { action: 'LAWYER_PASSWORD_RESET', entityId: sunita.id, actorId: admin.id } })).toBe(1);
    // they set their own and work again
    expect((await h.call('POST', '/api/staff/password', { cookie: temp.cookie, body: { currentPassword: 'temp pass 2026', newPassword: 'sunita new secret 88' } })).statusCode).toBe(200);
    expect((await staffLogin(h, 'sunita@law.example', 'sunita new secret 88', IP)).status).toBe(200);
  });
});
