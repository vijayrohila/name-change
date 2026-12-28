/**
 * End-to-end: the admin adds lawyers, sends them work, reviews it and pays them; lawyers see only
 * their own tasks and never the customer's contact details.
 */
import { seedCatalogue } from '../src/catalogue/seed.js';
import { AAD } from '../src/core/crypto.service.js';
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

async function submit(who: { cookie: string }, id: string, file: Buffer, mimeType = 'application/pdf') {
  const intent = await lawyerCall(who, 'POST', `tasks/${id}/result/upload-url`, { fileName: 'work.pdf', mimeType, sizeBytes: file.length });
  if (intent.statusCode !== 200) return intent;
  h.storage.browserUpload(intent.json().upload as PresignedUpload, file);
  return lawyerCall(who, 'POST', `tasks/${id}/result`, { uploadToken: intent.json().uploadToken });
}

beforeAll(async () => {
  h = await startHarness(54_334);
  await seedCatalogue(h.db);
  admin = await adminLogin(h);
  priya = await customerLogin(h, '9876543210');
  // A paid Gazette order whose affidavit the customer has approved.
  orderId = (await h.call('POST', '/api/customer/orders', {
    cookie: priya,
    body: { serviceId: 'gazette', planCode: 'standard', caseType: 'adult', stateCode: 'UP', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } },
  })).json().id;
  await h.db.order.update({ where: { id: orderId }, data: { state: 'IN_PROGRESS', stageKey: 'DRAFT_APPROVED', stageIndex: 3 } });
  const draft = (await adminCall('POST', `orders/${orderId}/drafts`, { kind: 'affidavit', body: 'I, PRIYA KUMARI, have changed my name to PRIYA SHARMA. Sworn at Lucknow.' })).json();
  await h.call('POST', `/api/customer/orders/${orderId}/drafts/${draft.id}/approve`, { cookie: priya });
  await h.db.user.updateMany({ where: { role: 'CUSTOMER' }, data: { emailEnc: h.crypto.encryptString('priya@example.com', AAD.userEmail) } });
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
    expect(h.crypto.decryptJson(p.bankDetailsEnc!, AAD.lawyerBank)).toEqual({ holder: 'Rakesh Mehta', accountNumber: '123456789012', ifsc: 'SBIN0001234' });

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
    expect(notary.items).toEqual([expect.objectContaining({ id: rakesh.id, name: 'Rakesh Mehta', city: 'Lucknow', openTasks: 0, status: 'ACTIVE' })]);
    expect(JSON.stringify(notary)).not.toContain('123456789012');
    expect((await adminCall('GET', 'lawyers?city=lucknow')).json().items).toHaveLength(2);
    const d = (await adminCall('GET', `lawyers/${rakesh.id}`)).json();
    expect(d.bank.ifsc).toBe('SBIN0001234');
    expect(await h.db.auditLog.count({ where: { action: 'LAWYER_BANK_VIEWED' } })).toBe(1);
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
    sunita.cookie = jar({ ns_at: cookiesOf(await h.call('POST', '/api/staff/password', { cookie: s1.cookie, body: { currentPassword: PASSWORD, newPassword: 'sunita own secret 77' } })).ns_at! });
    expect((await h.call('GET', '/api/lawyer/tasks', { cookie: sunita.cookie })).statusCode).toBe(200);
  });

  it('an admin who chose their own password (setup script) is not asked', async () => {
    expect((await h.call('GET', '/api/admin/me', { cookie: admin.cookie })).json()).toMatchObject({ role: 'ADMIN', passwordChangeRequired: false });
  });
});

describe('sending work', () => {
  const task = (over: object = {}) => ({ lawyerId: rakesh.id, workType: 'NOTARY', dueAt: inDays(2), brief: 'Notarise the approved name change affidavit for case below. Customer will sign at your office.', ...over });

  it('never lets a contact detail into the brief', async () => {
    for (const brief of ['Call the customer on 98765 43210 to fix a time.', 'Send the copy to priya@example.com when done.']) {
      const res = await adminCall('POST', `orders/${orderId}/tasks`, task({ brief }));
      expect(res.statusCode).toBe(400);
    }
  });

  it('checks the lawyer, the work type and the date', async () => {
    expect((await adminCall('POST', `orders/${orderId}/tasks`, task({ lawyerId: sunita.id }))).json().code).toBe('WORK_TYPE_NOT_OFFERED');
    expect((await adminCall('POST', `orders/${orderId}/tasks`, task({ dueAt: inDays(-1) }))).json().code).toBe('DUE_IN_PAST');
  });

  it('sends the case, at the lawyer\'s rate, once per kind of work, and tells the lawyer', async () => {
    const res = await adminCall('POST', `orders/${orderId}/tasks`, task());
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ workType: 'NOTARY', status: 'NEW', payoutPaise: 30_000 });
    taskId = res.json().id;
    expect((await adminCall('POST', `orders/${orderId}/tasks`, task())).json().code).toBe('TASK_ALREADY_OPEN');
    expect(h.updates.at(-1)).toEqual([rakesh.id, 'TASK_ASSIGNED']);
    const customerView = (await h.call('GET', `/api/customer/orders/${orderId}`, { cookie: priya })).json();
    expect(customerView.timeline.map((e: { type: string }) => e.type)).not.toContain('TASK_ASSIGNED');
  });
});

describe('the lawyer panel', () => {
  it('shows only my tasks, with no customer contact details anywhere', async () => {
    const list = (await lawyerCall(rakesh, 'GET', 'tasks')).json();
    expect(list.items).toEqual([expect.objectContaining({ id: taskId, caseNo: expect.stringMatching(/^NS-\d+$/), workType: 'NOTARY', status: 'NEW', payoutPaise: 30_000 })]);
    const d = (await lawyerCall(rakesh, 'GET', `tasks/${taskId}`)).json();
    expect(d.brief).toContain('Notarise');
    expect(d.drafts).toEqual([{ id: expect.any(String), kind: 'affidavit', version: 1, body: expect.stringContaining('PRIYA SHARMA') }]);
    // the approved affidavit prints for the notary; nobody else's task opens it
    const pdf = await lawyerCall(rakesh, 'GET', `tasks/${taskId}/drafts/${d.drafts[0].id}/pdf?topSpaceMm=110`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-disposition']).toMatch(/affidavit-v1\.pdf"$/);
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await lawyerCall(sunita, 'GET', `tasks/${taskId}/drafts/${d.drafts[0].id}/pdf`)).statusCode).toBe(404);
    expect((await lawyerCall(rakesh, 'GET', `tasks/${taskId}/drafts/${taskId}/pdf`)).statusCode).toBe(404);
    expect(await h.db.auditLog.count({ where: { action: 'DRAFT_PDF_VIEWED', actorRole: 'LAWYER', entityId: d.drafts[0].id } })).toBe(1);
    const everything = JSON.stringify([list, d]);
    expect(everything).not.toMatch(/9876543210|priya@example\.com/);

    expect((await lawyerCall(sunita, 'GET', `tasks/${taskId}`)).statusCode).toBe(404);
    expect((await lawyerCall(sunita, 'GET', 'tasks')).json().items).toEqual([]);
    expect((await h.call('GET', '/api/lawyer/tasks', { cookie: priya })).statusCode).toBe(403);
    expect((await h.call('GET', '/api/admin/lawyers', { cookie: rakesh.cookie })).statusCode).toBe(403);
  });

  it('accept first, then upload the work (real PDF only)', async () => {
    expect((await submit(rakesh, taskId, PDF)).json().code).toBe('TASK_NOT_WORKABLE');
    expect((await lawyerCall(rakesh, 'POST', `tasks/${taskId}/accept`)).json()).toEqual({ id: taskId, status: 'ACCEPTED' });
    expect((await lawyerCall(rakesh, 'POST', `tasks/${taskId}/accept`)).json().code).toBe('TASK_STATE_CHANGED');
    expect((await submit(rakesh, taskId, Buffer.from('MZ not a pdf'))).json().code).toBe('FILE_TYPE_NOT_ALLOWED');
    expect((await submit(rakesh, taskId, PDF)).json()).toEqual({ id: taskId, status: 'SUBMITTED' });
    const row = await h.db.lawyerTask.findUniqueOrThrow({ where: { id: taskId }, select: { resultS3Key: true, resultMimeType: true, resultSizeBytes: true } });
    expect(row.resultS3Key).toMatch(new RegExp(`^tasks/${taskId}/`));
    expect(row).toMatchObject({ resultMimeType: 'application/pdf', resultSizeBytes: PDF.length });
  });

  it('returned work is uploaded again; the old file is removed; then approved', async () => {
    const oldKey = (await h.db.lawyerTask.findUniqueOrThrow({ where: { id: taskId }, select: { resultS3Key: true } })).resultS3Key!;
    expect((await adminCall('POST', `tasks/${taskId}/return`, { reason: 'Stamp not visible' })).statusCode).toBe(400);
    expect((await adminCall('POST', `tasks/${taskId}/return`, { reason: 'POOR_QUALITY' })).json().status).toBe('REJECTED');
    expect(h.updates.at(-1)).toEqual([rakesh.id, 'TASK_RETURNED']);
    expect((await lawyerCall(rakesh, 'GET', `tasks/${taskId}`)).json()).toMatchObject({ status: 'REJECTED', returnReason: 'POOR_QUALITY' });

    expect((await submit(rakesh, taskId, Buffer.concat([PDF, Buffer.from(' v2')]))).json().status).toBe('SUBMITTED');
    expect(h.storage.objects.has(oldKey)).toBe(false);

    const dl = await adminCall('GET', `tasks/${taskId}/result/download`);
    expect(dl.statusCode).toBe(200);
    expect(h.storage.downloads.at(-1)!.fileName).toMatch(/^NS-\d+-notary\.pdf$/);
    expect(await h.db.auditLog.count({ where: { action: 'TASK_RESULT_VIEWED' } })).toBe(1);
    expect((await adminCall('POST', `tasks/${taskId}/approve`)).json().status).toBe('APPROVED');
    expect((await adminCall('POST', `tasks/${taskId}/approve`)).json().code).toBe('TASK_STATE_CHANGED');
  });

  it('a declined task frees the work type for another lawyer', async () => {
    const news = { workType: 'NEWS', dueAt: inDays(3), brief: 'Book the name change ad in one Hindi daily in Lucknow.' };
    const t = (await adminCall('POST', `orders/${orderId}/tasks`, { ...news, lawyerId: sunita.id })).json();
    expect((await lawyerCall(sunita, 'POST', `tasks/${t.id}/decline`, { reason: 'TOO_BUSY' })).json().status).toBe('DECLINED');
    // once declined, the lawyer no longer sees the brief or the case texts
    const closed = (await lawyerCall(sunita, 'GET', `tasks/${t.id}`)).json();
    expect(closed).toMatchObject({ status: 'DECLINED', brief: null, drafts: [] });
    expect((await adminCall('POST', `orders/${orderId}/tasks`, { ...news, lawyerId: sunita.id })).statusCode).toBe(201);
    const tasks = (await adminCall('GET', `orders/${orderId}/tasks`)).json();
    expect(tasks.map((x: { workType: string; status: string }) => `${x.workType}:${x.status}`)).toEqual(['NOTARY:APPROVED', 'NEWS:DECLINED', 'NEWS:NEW']);
    expect(tasks[0].lawyer).toMatchObject({ name: 'Rakesh Mehta' });
  });
});

describe('payouts', () => {
  it('collects approved, unpaid work of the period, once', async () => {
    expect((await lawyerCall(rakesh, 'GET', 'earnings')).json()).toEqual({ approvedNotInPayoutPaise: 30_000, approvedNotInPayoutTasks: 1, payoutPendingPaise: 0, paidPaise: 0 });
    const day = istToday();
    const p = await adminCall('POST', 'payouts', { lawyerId: rakesh.id, periodStart: day, periodEnd: day });
    expect(p.json()).toMatchObject({ amountPaise: 30_000, status: 'PENDING', tasks: 1 });
    expect((await adminCall('POST', 'payouts', { lawyerId: rakesh.id, periodStart: day, periodEnd: day })).json().code).toBe('NOTHING_TO_PAY');
    expect((await adminCall('POST', 'payouts', { lawyerId: sunita.id, periodStart: day, periodEnd: day })).json().code).toBe('NOTHING_TO_PAY');
    expect((await adminCall('POST', 'payouts', { lawyerId: rakesh.id, periodStart: day, periodEnd: '2020-01-01' })).statusCode).toBe(400);
    expect((await lawyerCall(rakesh, 'GET', 'earnings')).json()).toMatchObject({ approvedNotInPayoutPaise: 0, payoutPendingPaise: 30_000 });

    expect((await adminCall('POST', `payouts/${p.json().id}/paid`, { referenceNo: 'UTR-SBIN-0001' })).json().status).toBe('PAID');
    expect((await adminCall('POST', `payouts/${p.json().id}/paid`, { referenceNo: 'UTR-SBIN-0001' })).json().code).toBe('ALREADY_PAID');
    expect(h.updates.at(-1)).toEqual([rakesh.id, 'PAYOUT_PAID']);
    expect((await lawyerCall(rakesh, 'GET', 'payouts')).json().items).toEqual([expect.objectContaining({ amountPaise: 30_000, status: 'PAID', referenceNo: 'UTR-SBIN-0001', tasks: 1 })]);
    expect((await lawyerCall(sunita, 'GET', 'payouts')).json().items).toEqual([]);
    expect((await adminCall('GET', 'payouts?status=PAID')).json().items[0].lawyer.name).toBe('Rakesh Mehta');
  });
});

describe('switching a lawyer off', () => {
  it('ends their access and they can no longer get work', async () => {
    const before = await staffLogin(h, 'sunita@law.example', PASSWORD);
    expect((await adminCall('POST', `lawyers/${sunita.id}/deactivate`)).json().status).toBe('INACTIVE');
    expect((await h.call('POST', '/api/auth/refresh', { cookie: before.refresh })).statusCode).toBe(401);
    expect((await staffLogin(h, 'sunita@law.example', PASSWORD)).status).toBe(401);
    const res = await adminCall('POST', `orders/${orderId}/tasks`, { lawyerId: sunita.id, workType: 'NEWS', dueAt: inDays(3), brief: 'Book the ad in a Hindi daily.' });
    expect(res.json().code).toBe('LAWYER_NOT_FOUND');
    expect((await adminCall('POST', `lawyers/${sunita.id}/activate`)).json().status).toBe('ACTIVE');
  });
});
