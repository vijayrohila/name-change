/**
 * End-to-end: Razorpay checkout, verification, webhooks, partial payments, double payment and
 * refunds, against a fake Razorpay server that checks Basic auth like the real one.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { seedCatalogue } from '../src/catalogue/seed.js';
import { AAD } from '../src/core/crypto.service.js';
import { financialYear } from '../src/invoices/gst.js';
import type { PresignedUpload } from '../src/storage/object-storage.js';
import { FakeRazorpay } from './fake-razorpay.js';
import { adminLogin, customerLogin, startHarness, type Harness } from './harness.js';

const KEY_ID = 'rzp_test_naamsaathi1';
const KEY_SECRET = 'key-secret-' + randomBytes(8).toString('hex');
const WEBHOOK_SECRET = 'webhook-secret-' + randomBytes(8).toString('hex');

// ───────────── fake Razorpay ─────────────
const rzp = new FakeRazorpay(KEY_ID, KEY_SECRET);
const customerPays = (razorpayOrderId: string, status = 'captured', amount?: number) => rzp.customerPays(razorpayOrderId, status, amount);

// ───────────── app ─────────────
let h: Harness;
let priya = '';
let other = '';
let admin = { cookie: '', id: '' };

const order = async (planCode: string, caseType = 'adult') =>
  (await h.call('POST', '/api/customer/orders', {
    cookie: priya,
    body: { serviceId: 'gazette', planCode, caseType, stateCode: 'DL', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } },
  })).json() as { id: string; price: { totalPaise: number } };

const checkout = (orderId: string, kind: string, idempotencyKey: string = randomUUID(), cookie = priya) =>
  h.call('POST', `/api/customer/orders/${orderId}/payments`, { cookie, body: { kind, idempotencyKey } });

const verify = (orderId: string, body: object, cookie = priya) => h.call('POST', `/api/customer/orders/${orderId}/payments/verify`, { cookie, body });

const detail = async (orderId: string) => (await h.call('GET', `/api/customer/orders/${orderId}`, { cookie: priya })).json();

let eventNo = 0;
function webhook(event: string, payload: object, opts: { secret?: string; eventId?: string; spaced?: boolean } = {}) {
  const raw = JSON.stringify({ entity: 'event', event, payload, created_at: 1 }, null, opts.spaced ? 1 : undefined);
  const sig = createHmac('sha256', opts.secret ?? WEBHOOK_SECRET).update(raw).digest('hex');
  return h.call('POST', '/api/webhooks/razorpay', {
    raw,
    headers: { 'x-razorpay-signature': sig, 'x-razorpay-event-id': opts.eventId ?? `evt_${++eventNo}_${randomBytes(3).toString('hex')}` },
  });
}
const paymentEntity = (p: { razorpayOrderId: string; razorpayPaymentId: string }) => ({ payment: { entity: rzp.payments.get(p.razorpayPaymentId) } });

beforeAll(async () => {
  const base = await rzp.start();
  h = await startHarness(54_332, { RAZORPAY_KEY_ID: KEY_ID, RAZORPAY_KEY_SECRET: KEY_SECRET, RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET, RAZORPAY_BASE_URL: base, SELLER_LEGAL_NAME: 'NaamSaathi Legal Services Pvt Ltd', SELLER_GSTIN: '07ABCDE1234F1Z5', SELLER_ADDRESS: '12 Connaught Place, New Delhi 110001', SELLER_STATE_CODE: 'DL' });
  await seedCatalogue(h.db);
  priya = await customerLogin(h, '9876543210');
  other = await customerLogin(h, '9123456780');
  admin = await adminLogin(h);
});

afterAll(async () => {
  await h?.close();
  rzp.close();
});

describe('checkout', () => {
  it('starts a full payment with the amount from the order, and no personal data at Razorpay', async () => {
    const o = await order('premium');
    const res = await checkout(o.id, 'FULL');
    expect(res.statusCode).toBe(200);
    const c = res.json();
    expect(c).toMatchObject({ keyId: KEY_ID, amountPaise: o.price.totalPaise, currency: 'INR', name: 'NaamSaathi' });
    const sent = rzp.orders.get(c.razorpayOrderId)!;
    expect(sent).toMatchObject({ amount: o.price.totalPaise, currency: 'INR', payment_capture: true, notes: { orderId: o.id, kind: 'FULL' } });
    expect(sent.receipt).toMatch(/^NS-\d+-[0-9a-f]{8}$/);
    expect(JSON.stringify(sent)).not.toMatch(/Priya|98765/);
  });

  it('the same attempt sent twice gives the same checkout and one Razorpay order', async () => {
    const o = await order('premium');
    const key = randomUUID();
    // (Sent one after the other: PGlite has a single connection. The truly parallel case is
    // checked on real PostgreSQL by the integration script.)
    const before = rzp.orders.size;
    const a = await checkout(o.id, 'FULL', key);
    const b = await checkout(o.id, 'FULL', key);
    expect(a.json().razorpayOrderId).toBe(b.json().razorpayOrderId);
    expect(await h.db.payment.count({ where: { idempotencyKey: key } })).toBe(1);
    expect(rzp.orders.size - before).toBe(1);
    const elsewhere = await order('premium');
    expect((await checkout(elsewhere.id, 'FULL', key)).json().code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('allows a 50% advance only on plans that offer it, and no balance before any payment', async () => {
    const basic = await order('basic');
    expect((await checkout(basic.id, 'ADVANCE')).json().code).toBe('PAYMENT_NOT_AVAILABLE');
    expect((await checkout(basic.id, 'BALANCE')).json().code).toBe('PAYMENT_NOT_AVAILABLE');
    const std = await order('standard');
    expect((await checkout(std.id, 'ADVANCE')).json().amountPaise).toBe(Math.ceil(std.price.totalPaise / 2));
  });

  it("only for the customer's own orders", async () => {
    const o = await order('basic');
    expect((await checkout(o.id, 'FULL', randomUUID(), other)).statusCode).toBe(404);
    expect((await checkout(o.id, 'FULL', randomUUID(), admin.cookie)).statusCode).toBe(403);
    expect((await h.call('POST', `/api/customer/orders/${o.id}/payments`, { cookie: priya, body: { kind: 'FULL', idempotencyKey: randomUUID(), amountPaise: 1 } })).statusCode).toBe(400);
  });
});

describe('verification after Checkout', () => {
  it('refuses a forged signature and a payment for another amount', async () => {
    const o = await order('basic');
    const c = (await checkout(o.id, 'FULL')).json();
    const paid = customerPays(c.razorpayOrderId);
    const forged = { ...paid, razorpaySignature: createHmac('sha256', 'guess').update('x').digest('hex') };
    expect((await verify(o.id, forged)).json().code).toBe('INVALID_SIGNATURE');

    const c2 = (await checkout(o.id, 'FULL')).json();
    const cheap = customerPays(c2.razorpayOrderId, 'captured', 100);
    expect((await verify(o.id, cheap)).json().code).toBe('PAYMENT_MISMATCH');
    expect((await h.db.order.findUniqueOrThrow({ where: { id: o.id }, select: { paidPaise: true } })).paidPaise).toBe(0);
  });

  it('records the payment, starts the order and moves the tracker past documents already uploaded', async () => {
    const o = await order('standard');
    // Documents uploaded before paying
    const files: [string, Buffer, string][] = [
      ['id_proof_old_name', Buffer.from('%PDF-1.7 x'), 'application/pdf'],
      ['photos', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]), 'image/jpeg'],
      ['address_proof', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), 'image/png'],
    ];
    for (const [key, bytes, mimeType] of files) {
      const intent = (await h.call('POST', `/api/customer/orders/${o.id}/documents/upload-url`, { cookie: priya, body: { docTypeKey: key, fileName: 'f', mimeType, sizeBytes: bytes.length } })).json();
      h.storage.browserUpload(intent.upload as PresignedUpload, bytes);
      await h.call('POST', `/api/customer/orders/${o.id}/documents`, { cookie: priya, body: { uploadToken: intent.uploadToken } });
    }
    expect((await detail(o.id)).payNow.fullPaise).toBe(o.price.totalPaise);

    const c = (await checkout(o.id, 'FULL')).json();
    const res = await verify(o.id, customerPays(c.razorpayOrderId));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ result: 'captured', order: { state: 'IN_PROGRESS', stageKey: 'DOCS_VERIFIED', paidPaise: o.price.totalPaise } });

    const d = await detail(o.id);
    expect(d.payNow).toEqual({ fullPaise: null, advancePaise: null, balancePaise: null });
    expect(d.payments).toMatchObject([{ kind: 'FULL', status: 'CAPTURED', amountPaise: o.price.totalPaise, method: 'upi' }]);
    expect(d.stages.slice(0, 2).map((s: { status: string }) => s.status)).toEqual(['done', 'done']);
    expect(d.timeline.map((e: { type: string }) => e.type)).toContain('PAYMENT_CAPTURED');

    // the same success reported again (browser retry, then the webhook) changes nothing
    const again = customerPays(c.razorpayOrderId);
    expect((await verify(o.id, { ...again, razorpayPaymentId: [...rzp.payments.keys()].at(-2)!, razorpaySignature: createHmac('sha256', KEY_SECRET).update(`${c.razorpayOrderId}|${[...rzp.payments.keys()].at(-2)!}`).digest('hex') })).json().result).toBe('already');
    expect((await webhook('payment.captured', { payment: { entity: rzp.payments.get([...rzp.payments.keys()].at(-2)!) } })).json().status).toBe('ok');
    expect((await h.db.order.findUniqueOrThrow({ where: { id: o.id }, select: { paidPaise: true } })).paidPaise).toBe(o.price.totalPaise);
  });

  it('captures a payment that stopped at "authorized"', async () => {
    const o = await order('basic');
    const c = (await checkout(o.id, 'FULL')).json();
    const p = customerPays(c.razorpayOrderId, 'authorized');
    expect((await verify(o.id, p)).json().result).toBe('captured');
    expect(rzp.payments.get(p.razorpayPaymentId)!.status).toBe('captured');
  });
});

describe('webhooks', () => {
  it('refuses a wrong secret and re-serialised bytes', async () => {
    expect((await webhook('payment.captured', {}, { secret: 'not-the-secret' })).json().code).toBe('INVALID_SIGNATURE');
    const raw = JSON.stringify({ event: 'payment.captured', payload: {} });
    const sig = createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex');
    const res = await h.call('POST', '/api/webhooks/razorpay', { raw: raw.replace(':', ': '), headers: { 'x-razorpay-signature': sig } });
    expect(res.statusCode).toBe(400);
    expect((await h.call('POST', '/api/webhooks/razorpay', { raw })).statusCode).toBe(400);
  });

  it('advance by webhook only (browser closed), then the balance', async () => {
    const o = await order('standard');
    const c = (await checkout(o.id, 'ADVANCE')).json();
    const p = customerPays(c.razorpayOrderId);
    const eventId = 'evt_advance_1';
    expect((await webhook('payment.captured', paymentEntity(p), { eventId, spaced: true })).json().status).toBe('ok');
    expect((await webhook('payment.captured', paymentEntity(p), { eventId, spaced: true })).json().status).toBe('duplicate');

    let d = await detail(o.id);
    const advance = Math.ceil(o.price.totalPaise / 2);
    expect(d.state).toBe('IN_PROGRESS');
    expect(d.price.paidPaise).toBe(advance);
    expect(d.payNow.balancePaise).toBe(o.price.totalPaise - advance);
    const pay = await h.db.payment.findFirstOrThrow({ where: { razorpayOrderId: c.razorpayOrderId }, select: { signatureVerifiedAt: true } });
    expect(pay.signatureVerifiedAt).toBeNull(); // proven by the webhook signature, not by Checkout

    const b = (await checkout(o.id, 'BALANCE')).json();
    expect(b.amountPaise).toBe(o.price.totalPaise - advance);
    await verify(o.id, customerPays(b.razorpayOrderId));
    d = await detail(o.id);
    expect(d.price.paidPaise).toBe(o.price.totalPaise);
    expect(d.payments.map((x: { kind: string }) => x.kind)).toEqual(['ADVANCE', 'BALANCE']);
  });

  it('a failed try, then success on the same Razorpay order', async () => {
    const o = await order('basic');
    const c = (await checkout(o.id, 'FULL')).json();
    const failed = customerPays(c.razorpayOrderId, 'failed');
    await webhook('payment.failed', { payment: { entity: { ...rzp.payments.get(failed.razorpayPaymentId), error_code: 'BAD_REQUEST_ERROR' } } });
    expect(await h.db.payment.findFirstOrThrow({ where: { razorpayOrderId: c.razorpayOrderId }, select: { status: true, failureCode: true } })).toEqual({ status: 'FAILED', failureCode: 'BAD_REQUEST_ERROR' });
    // the customer can reopen the same checkout and pay
    expect((await checkout(o.id, 'FULL')).statusCode).toBe(200);
    await webhook('payment.captured', paymentEntity(customerPays(c.razorpayOrderId)));
    expect((await detail(o.id)).state).toBe('IN_PROGRESS');
  });

  it('paying twice never counts twice: the extra payment is flagged for refund, hidden from the customer', async () => {
    const o = await order('basic');
    const first = (await checkout(o.id, 'FULL')).json();
    const second = (await checkout(o.id, 'FULL')).json(); // a second tab, opened before paying
    await verify(o.id, customerPays(first.razorpayOrderId));
    await webhook('payment.captured', paymentEntity(customerPays(second.razorpayOrderId)));

    const row = await h.db.order.findUniqueOrThrow({ where: { id: o.id }, select: { paidPaise: true, totalPaise: true } });
    expect(row.paidPaise).toBe(row.totalPaise);
    const extra = await h.db.payment.findFirstOrThrow({ where: { razorpayOrderId: second.razorpayOrderId }, select: { status: true, appliedToOrder: true } });
    expect(extra).toEqual({ status: 'CAPTURED', appliedToOrder: false });
    expect((await detail(o.id)).timeline.map((e: { type: string }) => e.type)).not.toContain('PAYMENT_NEEDS_REFUND');
    const forAdmin = (await h.call('GET', `/api/admin/orders/${o.id}`, { cookie: admin.cookie })).json();
    expect(forAdmin.timeline.map((e: { type: string }) => e.type)).toContain('PAYMENT_NEEDS_REFUND');
    expect(await h.db.auditLog.count({ where: { action: 'PAYMENT_EXCESS' } })).toBe(1);
  });
});

describe('refunds (admin)', () => {
  let paymentId = '';
  let orderId = '';
  let total = 0;

  beforeAll(async () => {
    const o = await order('basic');
    orderId = o.id;
    total = o.price.totalPaise;
    const c = (await checkout(o.id, 'FULL')).json();
    await verify(o.id, customerPays(c.razorpayOrderId));
    paymentId = (await h.db.payment.findFirstOrThrow({ where: { razorpayOrderId: c.razorpayOrderId }, select: { id: true } })).id;
  });

  const refund = (amountPaise: number, cookie = admin.cookie) =>
    h.call('POST', `/api/admin/payments/${paymentId}/refund`, { cookie, body: { amountPaise, reason: 'Customer cancelled within 24 hours' } });
  const state = async () => ({
    order: (await h.db.order.findUniqueOrThrow({ where: { id: orderId }, select: { paidPaise: true } })).paidPaise,
    payment: await h.db.payment.findUniqueOrThrow({ where: { id: paymentId }, select: { status: true, refundedPaise: true } }),
  });

  it('only admins refund', async () => {
    expect((await refund(100, priya)).statusCode).toBe(403);
  });

  it('a part refund lowers what the order has been paid, with the reason encrypted and audited', async () => {
    const res = await refund(50_000);
    expect(res.json()).toMatchObject({ status: 'PROCESSED' });
    expect(await state()).toEqual({ order: total - 50_000, payment: { status: 'PARTIALLY_REFUNDED', refundedPaise: 50_000 } });
    expect(rzp.refunds.at(-1)).toMatchObject({ amount: 50_000, notes: { refundId: res.json().refundId } });
    const r = await h.db.refund.findUniqueOrThrow({ where: { id: res.json().refundId }, select: { reasonEnc: true } });
    expect(Buffer.from(r.reasonEnc!).includes(Buffer.from('cancelled'))).toBe(false);
    expect(h.crypto.decryptString(r.reasonEnc!, AAD.refundReason)).toBe('Customer cancelled within 24 hours');
    expect(await h.db.auditLog.count({ where: { action: 'REFUND_CREATED', actorId: admin.id } })).toBe(1);
  });

  it('never more than what is left', async () => {
    expect((await refund(total)).json().code).toBe('REFUND_TOO_LARGE');
  });

  it('when Razorpay refuses, everything is put back', async () => {
    rzp.refundMode = 'refuse';
    expect((await refund(10_000)).json().code).toBe('REFUND_REFUSED');
    rzp.refundMode = 'processed';
    expect(await state()).toEqual({ order: total - 50_000, payment: { status: 'PARTIALLY_REFUNDED', refundedPaise: 50_000 } });
  });

  it('a pending refund is settled by the webhooks: processed, or failed and put back', async () => {
    rzp.refundMode = 'pending';
    const ok = (await refund(10_000)).json();
    const bad = (await refund(20_000)).json();
    rzp.refundMode = 'processed';
    expect([ok.status, bad.status]).toEqual(['PENDING', 'PENDING']);
    const [rOk, rBad] = rzp.refunds.slice(-2);
    // at Razorpay the failed refund no longer counts as refunded
    rBad!.status = 'failed';
    rzp.payments.get(rBad!.payment_id)!.amount_refunded -= rBad!.amount;
    await webhook('refund.processed', { refund: { entity: { ...rOk, status: 'processed' } } });
    await webhook('refund.failed', { refund: { entity: { ...rBad, status: 'failed' } } });
    await webhook('refund.failed', { refund: { entity: { ...rBad, status: 'failed' } } }); // re-sent: undone once only
    expect(await h.db.refund.findUniqueOrThrow({ where: { id: ok.refundId }, select: { status: true } })).toEqual({ status: 'PROCESSED' });
    expect(await h.db.refund.findUniqueOrThrow({ where: { id: bad.refundId }, select: { status: true } })).toEqual({ status: 'FAILED' });
    expect(await state()).toEqual({ order: total - 60_000, payment: { status: 'PARTIALLY_REFUNDED', refundedPaise: 60_000 } });
  });

  it('the Razorpay key never failed auth', () => {
    expect(rzp.badAuth).toBe(0);
  });
});

describe('GST invoices', () => {
  // a fresh customer: the earlier tests used up the first one's checkout rate limit
  let buyer = '';
  beforeAll(async () => {
    buyer = await customerLogin(h, '9555500001');
  });
  const fyPrefix = () => { const fy = financialYear(new Date()); return `NS/${fy.slice(2, 4)}-${fy.slice(5, 7)}/`; };
  const orderIn = async (stateCode: string, planCode = 'basic') =>
    (await h.call('POST', '/api/customer/orders', {
      cookie: buyer,
      body: { serviceId: 'gazette', planCode, caseType: 'adult', stateCode, answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } },
    })).json() as { id: string; price: { totalPaise: number } };
  const invoicesOf = async (orderId: string) => (await h.call('GET', `/api/customer/orders/${orderId}/invoices`, { cookie: buyer })).json() as { id: string; invoiceNo: string; totalPaise: number }[];

  it('a payment in our state gets a numbered invoice with CGST + SGST', async () => {
    const o = await orderIn('DL');
    const c = (await checkout(o.id, 'FULL', randomUUID(), buyer)).json();
    await verify(o.id, customerPays(c.razorpayOrderId), buyer);
    const list = await invoicesOf(o.id);
    expect(list).toHaveLength(1);
    expect(list[0]!.invoiceNo.startsWith(fyPrefix())).toBe(true);
    expect(list[0]!.totalPaise).toBe(o.price.totalPaise);
    const row = await h.db.invoice.findUniqueOrThrow({ where: { id: list[0]!.id }, select: { placeOfSupply: true, cgstPaise: true, sgstPaise: true, igstPaise: true, taxablePaise: true, snapshotEnc: true } });
    expect(row).toMatchObject({ placeOfSupply: '07', igstPaise: 0, taxablePaise: 399_900, cgstPaise: 35_991, sgstPaise: 35_991 });
    expect(Buffer.from(row.snapshotEnc).includes(Buffer.from('Connaught'))).toBe(false); // stored encrypted
  });

  it('another state gets IGST', async () => {
    const o = await orderIn('MH');
    const c = (await checkout(o.id, 'FULL', randomUUID(), buyer)).json();
    await verify(o.id, customerPays(c.razorpayOrderId), buyer);
    const [inv] = await invoicesOf(o.id);
    expect(await h.db.invoice.findUniqueOrThrow({ where: { id: inv!.id }, select: { placeOfSupply: true, igstPaise: true, cgstPaise: true } })).toEqual({ placeOfSupply: '27', igstPaise: 71_982, cgstPaise: 0 });
  });

  it('an advance and the balance get one invoice each, adding up to the order', async () => {
    const o = await orderIn('DL', 'standard');
    await verify(o.id, customerPays((await checkout(o.id, 'ADVANCE', randomUUID(), buyer)).json().razorpayOrderId), buyer);
    await verify(o.id, customerPays((await checkout(o.id, 'BALANCE', randomUUID(), buyer)).json().razorpayOrderId), buyer);
    const list = await invoicesOf(o.id);
    expect(list).toHaveLength(2);
    expect(list[0]!.totalPaise + list[1]!.totalPaise).toBe(o.price.totalPaise);
  });

  it('an extra (second) payment gets no invoice: it is refunded instead', async () => {
    const o = await orderIn('DL');
    const first = (await checkout(o.id, 'FULL', randomUUID(), buyer)).json();
    const second = (await checkout(o.id, 'FULL', randomUUID(), buyer)).json();
    await verify(o.id, customerPays(first.razorpayOrderId), buyer);
    await webhook('payment.captured', paymentEntity(customerPays(second.razorpayOrderId)));
    expect(await invoicesOf(o.id)).toHaveLength(1);
  });

  it('numbers run 1, 2, 3 … with no gaps', async () => {
    const all = await h.db.invoice.findMany({ where: { financialYear: financialYear(new Date()) }, orderBy: { seq: 'asc' }, select: { seq: true, invoiceNo: true } });
    expect(all.map((i) => i.seq)).toEqual(all.map((_, i) => i + 1));
    expect(all.every((i) => i.invoiceNo.length <= 16)).toBe(true);
  });

  it('the PDF: to its owner and the admin (audited), never to another customer', async () => {
    const o = await orderIn('DL');
    await verify(o.id, customerPays((await checkout(o.id, 'FULL', randomUUID(), buyer)).json().razorpayOrderId), buyer);
    const [inv] = await invoicesOf(o.id);
    const res = await h.call('GET', `/api/customer/invoices/${inv!.id}/pdf`, { cookie: buyer });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="NS-\d\d-\d\d-\d{6}\.pdf"$/);
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await h.call('GET', `/api/customer/invoices/${inv!.id}/pdf`, { cookie: other })).statusCode).toBe(404);
    expect((await h.call('GET', `/api/customer/orders/${o.id}/invoices`, { cookie: other })).statusCode).toBe(404);
    expect((await h.call('GET', `/api/admin/invoices/${inv!.id}/pdf`, { cookie: admin.cookie })).statusCode).toBe(200);
    expect(await h.db.auditLog.count({ where: { action: 'INVOICE_VIEWED', entityId: inv!.id } })).toBe(1);
  });

  it('the payment message carries the invoice; the email sender renders that same PDF', async () => {
    const o = await orderIn('DL');
    await verify(o.id, customerPays((await checkout(o.id, 'FULL', randomUUID(), buyer)).json().razorpayOrderId), buyer);
    const [inv] = await invoicesOf(o.id);
    expect(h.updates.filter((u) => u[0] === o.id)).toEqual([[o.id, 'PAYMENT_RECEIVED', { kind: 'INVOICE', id: inv!.id }]]);
    const { documentPdfForEmail } = await import('../src/invoices/invoices.service.js');
    const doc = await documentPdfForEmail(h.db, h.crypto, { kind: 'INVOICE', id: inv!.id });
    expect(doc!.fileName).toBe(`${inv!.invoiceNo.replace(/\//g, '-')}.pdf`);
    expect(doc!.pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(await documentPdfForEmail(h.db, h.crypto, { kind: 'INVOICE', id: randomUUID() })).toBeNull();
    expect(await h.db.auditLog.count({ where: { action: 'INVOICE_VIEWED', entityId: inv!.id } })).toBe(0); // not a staff view
  });
});

describe('GST credit notes', () => {
  let buyer = '';
  let buyerOrderId = '';
  beforeAll(async () => {
    buyer = await customerLogin(h, '9555500002');
  });
  const paidOrder = async () => {
    const o = (await h.call('POST', '/api/customer/orders', {
      cookie: buyer,
      body: { serviceId: 'gazette', planCode: 'basic', caseType: 'adult', stateCode: 'DL', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } },
    })).json() as { id: string; price: { totalPaise: number } };
    const c = (await checkout(o.id, 'FULL', randomUUID(), buyer)).json();
    await verify(o.id, customerPays(c.razorpayOrderId), buyer);
    const payment = await h.db.payment.findFirstOrThrow({ where: { razorpayOrderId: c.razorpayOrderId }, select: { id: true } });
    const invoice = await h.db.invoice.findUniqueOrThrow({ where: { paymentId: payment.id } });
    return { o, paymentId: payment.id, invoice };
  };
  const refund = (paymentId: string, amountPaise: number) =>
    h.call('POST', `/api/admin/payments/${paymentId}/refund`, { cookie: admin.cookie, body: { amountPaise, reason: 'Customer cancelled before work started' } });
  const notesOf = async (orderId: string) => (await h.call('GET', `/api/customer/orders/${orderId}/credit-notes`, { cookie: buyer })).json() as { id: string; creditNoteNo: string; totalPaise: number; invoiceId: string }[];

  it('a processed refund gets a credit note against its invoice; part refunds add up to the invoice exactly', async () => {
    rzp.refundMode = 'processed';
    const { o, paymentId, invoice } = await paidOrder();
    expect((await refund(paymentId, 100_000)).json().status).toBe('PROCESSED');
    let notes = await notesOf(o.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ totalPaise: 100_000, invoiceId: invoice.id });
    expect(notes[0]!.creditNoteNo).toMatch(/^CN\/\d\d-\d\d\/\d{6}$/);

    await refund(paymentId, invoice.totalPaise - 100_000);
    notes = await notesOf(o.id);
    expect(notes).toHaveLength(2);
    const sum = await h.db.creditNote.aggregate({ where: { invoiceId: invoice.id }, _sum: { taxablePaise: true, cgstPaise: true, sgstPaise: true, igstPaise: true, totalPaise: true } });
    expect(sum._sum).toEqual({ taxablePaise: invoice.taxablePaise, cgstPaise: invoice.cgstPaise, sgstPaise: invoice.sgstPaise, igstPaise: invoice.igstPaise, totalPaise: invoice.totalPaise });
  });

  it('a refused refund gets none; a pending one gets it when the webhook says processed (once, even if re-sent)', async () => {
    const { o, paymentId } = await paidOrder();
    buyerOrderId = o.id;
    rzp.refundMode = 'refuse';
    await refund(paymentId, 10_000);
    expect(await notesOf(o.id)).toHaveLength(0);
    rzp.refundMode = 'pending';
    expect((await refund(paymentId, 20_000)).json().status).toBe('PENDING');
    expect(await notesOf(o.id)).toHaveLength(0);
    const r = rzp.refunds.at(-1)!;
    await webhook('refund.processed', { refund: { entity: { ...r, status: 'processed' } } });
    await webhook('refund.processed', { refund: { entity: { ...r, status: 'processed' } } });
    rzp.refundMode = 'processed';
    const notes = await notesOf(o.id);
    expect(notes.map((n) => n.totalPaise)).toEqual([20_000]);
    // the customer hears once (not per webhook), with the credit note attached
    expect(h.updates.filter((u) => u[0] === o.id && u[1] === 'REFUND_PROCESSED')).toEqual([[o.id, 'REFUND_PROCESSED', { kind: 'CREDIT_NOTE', id: notes[0]!.id }]]);
    const { documentPdfForEmail } = await import('../src/invoices/invoices.service.js');
    const doc = await documentPdfForEmail(h.db, h.crypto, { kind: 'CREDIT_NOTE', id: notes[0]!.id });
    expect(doc!.fileName).toMatch(/^CN-\d\d-\d\d-\d{6}\.pdf$/);
  });

  it('credit note numbers run 1, 2, 3 … in their own series; the PDF to its owner and the admin only', async () => {
    const all = await h.db.creditNote.findMany({ orderBy: { seq: 'asc' }, select: { seq: true, creditNoteNo: true, id: true, orderId: true } });
    expect(all.map((n) => n.seq)).toEqual(all.map((_, i) => i + 1));
    const one = (await notesOf(buyerOrderId))[0]!; // one of this customer's own
    const res = await h.call('GET', `/api/customer/credit-notes/${one.id}/pdf`, { cookie: buyer });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await h.call('GET', `/api/customer/credit-notes/${one.id}/pdf`, { cookie: other })).statusCode).toBe(404);
    expect((await h.call('GET', `/api/admin/credit-notes/${one.id}/pdf`, { cookie: admin.cookie })).statusCode).toBe(200);
    expect(await h.db.auditLog.count({ where: { action: 'CREDIT_NOTE_VIEWED', entityId: one.id } })).toBe(1);
  });
});

describe('GSTR-1 export (admin)', () => {
  const ist = new Date(Date.now() + 5.5 * 3_600_000);
  const month = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}`;
  const q = `from=${month}&to=${month}`;

  it('admin only; the period is checked', async () => {
    const customer = await customerLogin(h, '9555500003');
    expect((await h.call('GET', `/api/admin/reports/gstr1?${q}`, { cookie: customer })).statusCode).toBe(403);
    for (const bad of ['from=2026-12&to=2026-11', 'from=2026-01&to=2026-04', 'from=2026-13&to=2026-13', `from=${month}`, `${q}&x=1`]) {
      expect((await h.call('GET', `/api/admin/reports/gstr1?${bad}`, { cookie: admin.cookie })).statusCode, bad).toBe(400);
    }
    expect((await h.call('GET', `/api/admin/reports/gstr1/b2b?${q}`, { cookie: admin.cookie })).statusCode).toBe(400);
  });

  it('this month: every invoice and credit note counted, B2CS net of credit notes, ranges, no personal data', async () => {
    const res = await h.call('GET', `/api/admin/reports/gstr1?${q}`, { cookie: admin.cookie });
    expect(res.statusCode).toBe(200);
    const r = res.json();
    const [invoices, notes] = await Promise.all([h.db.invoice.findMany({ select: { taxablePaise: true, totalPaise: true } }), h.db.creditNote.findMany({ select: { taxablePaise: true, totalPaise: true } })]);
    expect(invoices.length).toBeGreaterThan(5);
    expect(notes.length).toBeGreaterThan(1);
    expect(r.summary.invoices).toBe(invoices.length);
    expect(r.summary.creditNotes).toBe(notes.length);
    const sum = (xs: { taxablePaise: number }[]) => xs.reduce((s, x) => s + x.taxablePaise, 0);
    expect(r.summary.net.taxablePaise).toBe(sum(invoices) - sum(notes));
    // all buyers here are small Delhi / same-state or inter-state below the limit: everything is B2CS
    expect(r.b2cl).toEqual([]);
    expect(r.b2cs.reduce((s: number, x: { taxablePaise: number }) => s + x.taxablePaise, 0)).toBe(sum(invoices) - sum(notes));
    expect(r.hsn).toEqual([expect.objectContaining({ sac: '9982', ratePct: 18, taxablePaise: sum(invoices) - sum(notes) })]);
    expect(r.docs[0]).toMatchObject({ nature: 'Invoices for outward supply', total: invoices.length, cancelled: 0 });
    expect(r.docs[0].from).toMatch(/\/000001$/);
    expect(r.docs.at(-1)).toMatchObject({ nature: 'Credit Note', total: notes.length });
    expect(JSON.stringify(r)).not.toMatch(/Priya|9555|98765/);
    expect(await h.db.auditLog.count({ where: { action: 'GSTR1_VIEWED', entity: 'gstr1', entityId: `${month}..${month}` } })).toBe(1);
  });

  it('each section downloads as an Offline Tool CSV; the export is audited', async () => {
    for (const section of ['b2cs', 'b2cl', 'cdnur', 'hsn', 'docs']) {
      const res = await h.call('GET', `/api/admin/reports/gstr1/${section}?${q}`, { cookie: admin.cookie });
      expect(res.statusCode, section).toBe(200);
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(res.headers['content-disposition']).toBe(`attachment; filename="GSTR1-${month}-${section}.csv"`);
      expect(res.body.endsWith('\r\n')).toBe(true);
    }
    const b2cs = (await h.call('GET', `/api/admin/reports/gstr1/b2cs?${q}`, { cookie: admin.cookie })).body.split('\r\n');
    expect(b2cs[0]).toBe('Type,Place Of Supply,Rate,Applicable % of Tax Rate,Taxable Value,Cess Amount,E-Commerce GSTIN');
    expect(b2cs[1]).toMatch(/^OE,07-Delhi,18,,\d+\.\d\d,,$/);
    expect(await h.db.auditLog.count({ where: { action: 'GSTR1_EXPORTED' } })).toBe(6);
  });
});

describe('daily check against Razorpay (admin)', () => {
  const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  let missed = { orderId: '', paymentId: '' };
  let held = '';
  let foreign = '';

  beforeAll(async () => {
    const buyer = other; // the OTP route allows 5 logins per 10 minutes from one address
    const mk = async () =>
      (await h.call('POST', '/api/customer/orders', { cookie: buyer, body: { serviceId: 'gazette', planCode: 'basic', caseType: 'adult', stateCode: 'DL', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } } })).json().id as string;
    // 1. paid at Razorpay, but the browser closed and the webhook never came
    missed.orderId = await mk();
    const c1 = (await checkout(missed.orderId, 'FULL', randomUUID(), buyer)).json();
    missed.paymentId = rzp.customerPays(c1.razorpayOrderId).razorpayPaymentId;
    // 2. money held (authorized) but never captured
    const c2 = (await checkout(await mk(), 'FULL', randomUUID(), buyer)).json();
    held = rzp.customerPays(c2.razorpayOrderId, 'authorized').razorpayPaymentId;
    // 3. a payment on a Razorpay order we never created (another integration, or a mistake)
    foreign = 'pay_' + randomUUID().replace(/-/g, '').slice(0, 14);
    rzp.payments.set(foreign, { id: foreign, order_id: 'order_notours1234', amount: 5_000, currency: 'INR', status: 'captured', method: 'card', amount_refunded: 0, created_at: Math.floor(Date.now() / 1000) });
    h.updates.length = 0;
  });

  it('admin only; the day is checked', async () => {
    expect((await h.call('POST', '/api/admin/reconciliation/run', { cookie: other, body: { day: today() } })).statusCode).toBe(403);
    expect((await h.call('POST', '/api/admin/reconciliation/run', { cookie: admin.cookie, body: { day: '2026-13-01' } })).statusCode).toBe(400);
    expect((await h.call('POST', '/api/admin/reconciliation/run', { cookie: admin.cookie, body: { day: '2999-01-01' } })).json().code).toBe('DAY_IN_FUTURE');
  });

  it('repairs a missed capture (order paid, invoice issued) and reports what it cannot fix; admins are told', async () => {
    const res = await h.call('POST', '/api/admin/reconciliation/run', { cookie: admin.cookie, body: { day: today() } });
    expect(res.statusCode).toBe(200);
    const run = res.json();
    expect(run).toMatchObject({ status: 'ISSUES', trigger: 'ADMIN' });
    expect(run.repaired).toBeGreaterThanOrEqual(1);
    expect(run.checked).toBeGreaterThan(10);
    const mine = (run.issues as { kind: string; razorpayPaymentId: string; resolved?: boolean }[]).filter((i) => [missed.paymentId, held, foreign].includes(i.razorpayPaymentId));
    expect(mine.map((i) => i.kind).sort()).toEqual(['MISSED_CAPTURE', 'NOT_CAPTURED', 'UNKNOWN_PAYMENT']);
    expect(mine.find((i) => i.kind === 'MISSED_CAPTURE')!.resolved).toBe(true);
    // the earlier tests' deliberate double payment on one Razorpay order is caught too; refunds all match
    expect((run.issues as { kind: string }[]).filter((i) => i.kind === 'SECOND_PAYMENT')).toHaveLength(1);
    expect((run.issues as { kind: string }[]).filter((i) => ['REFUND_MISMATCH', 'AMOUNT_MISMATCH', 'STATUS_MISMATCH', 'NOT_PAID_THERE'].includes(i.kind))).toEqual([]);

    const order = await h.db.order.findUniqueOrThrow({ where: { id: missed.orderId }, select: { state: true, paidPaise: true, totalPaise: true } });
    expect(order).toMatchObject({ state: 'IN_PROGRESS' });
    expect(order.paidPaise).toBe(order.totalPaise);
    expect(await h.db.invoice.count({ where: { orderId: missed.orderId } })).toBe(1);
    expect(JSON.stringify(run)).not.toMatch(/9123456780|Priya|@/);
    const admins = await h.db.user.findMany({ where: { role: 'ADMIN' }, select: { id: true } });
    expect(h.updates.filter((u) => u[1] === 'RECONCILIATION_ISSUES').map((u) => u[0]).sort()).toEqual(admins.map((a) => a.id).sort());
    expect(await h.db.auditLog.count({ where: { action: 'RECONCILIATION_RUN', entityId: today() } })).toBe(1);
  });

  it('a second run of the same day replaces the first; the repaired payment now simply matches', async () => {
    const run = (await h.call('POST', '/api/admin/reconciliation/run', { cookie: admin.cookie, body: { day: today() } })).json();
    expect(run.repaired).toBe(0); // nothing left to repair
    const issues = run.issues as { kind: string; razorpayPaymentId: string; resolved?: boolean }[];
    expect(issues.some((i) => i.razorpayPaymentId === missed.paymentId)).toBe(false); // now simply matches
    expect(issues.filter((i) => [held, foreign].includes(i.razorpayPaymentId)).map((i) => i.kind).sort()).toEqual(['NOT_CAPTURED', 'UNKNOWN_PAYMENT']);
    // a capture that cannot be repaired (amount not ours) stays open, never silently accepted
    expect(issues.filter((i) => i.kind === 'MISSED_CAPTURE').every((i) => i.resolved === false)).toBe(true);
    expect(await h.db.reconciliationRun.count()).toBe(1);
    const list = (await h.call('GET', '/api/admin/reconciliation?limit=5', { cookie: admin.cookie })).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ status: 'ISSUES', repaired: 0 });
  });

  it('a payment recorded here that Razorpay does not have as captured is reported', async () => {
    const p = await h.db.payment.findFirstOrThrow({ where: { razorpayPaymentId: missed.paymentId }, select: { id: true } });
    rzp.payments.get(missed.paymentId)!.created_at -= 3 * 86_400; // not in the day's list any more
    rzp.payments.get(missed.paymentId)!.status = 'failed';
    const run = (await h.call('POST', '/api/admin/reconciliation/run', { cookie: admin.cookie, body: { day: today() } })).json();
    expect((run.issues as { kind: string; paymentId?: string }[]).find((i) => i.kind === 'NOT_PAID_THERE')).toMatchObject({ paymentId: p.id });
  });
});

describe('payment hardening (security review)', () => {
  it('the daily check never repairs a payment Razorpay has already refunded: a person decides', async () => {
    const { compareDay } = await import('../src/payments/reconciliation.js');
    const ours = [{ id: 'p1', orderId: 'o1', razorpayOrderId: 'order_1', razorpayPaymentId: null, status: 'CREATED' as const, amountPaise: 100, refundedPaise: 0 }];
    const refunded = compareDay([{ id: 'pay_1', order_id: 'order_1', amount: 100, currency: 'INR', status: 'refunded', method: 'upi', amount_refunded: 100 }], ours);
    expect(refunded.repairs).toEqual([]);
    expect(refunded.issues.map((i) => i.kind)).toEqual(['STATUS_MISMATCH']);
    const partly = compareDay([{ id: 'pay_1', order_id: 'order_1', amount: 100, currency: 'INR', status: 'captured', method: 'upi', amount_refunded: 40 }], ours);
    expect(partly.repairs).toEqual([]);
  });

  it('the invoice prints the GST rate the order was priced at, even after the admin changes it', async () => {
    const buyer = other;
    const o = (await h.call('POST', '/api/customer/orders', { cookie: buyer, body: { serviceId: 'gazette', planCode: 'basic', caseType: 'adult', stateCode: 'DL', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } } })).json();
    await h.db.service.update({ where: { id: 'gazette' }, data: { gstBps: 500 } });
    try {
      await verify(o.id, customerPays((await checkout(o.id, 'FULL', randomUUID(), buyer)).json().razorpayOrderId), buyer);
      const inv = await h.db.invoice.findFirstOrThrow({ where: { orderId: o.id }, select: { snapshotEnc: true, cgstPaise: true, sgstPaise: true, taxablePaise: true } });
      const snap = h.crypto.decryptJson<{ line: { ratePct: number } }>(inv.snapshotEnc, AAD.invoiceSnapshot);
      expect(snap.line.ratePct).toBe(18);
      expect(inv.cgstPaise + inv.sgstPaise).toBe(Math.round(inv.taxablePaise * 0.18));
    } finally {
      await h.db.service.update({ where: { id: 'gazette' }, data: { gstBps: 1800 } });
    }
  });

  it('advance + balance invoices add up exactly to the order (no paisa lost to rounding)', async () => {
    const { invoiceAmounts } = await import('../src/invoices/gst.js');
    const order = { totalPaise: 1_000_001, gstPaise: 152_543, govtFeePaise: 333 };
    const adv = invoiceAmounts({ amountPaise: 333_333, order, intraState: true });
    const bal = invoiceAmounts({ amountPaise: 666_668, order, intraState: true, invoiced: { taxPaise: adv.cgstPaise + adv.sgstPaise, reimbursementPaise: adv.reimbursementPaise, totalPaise: adv.totalPaise } });
    expect(adv.cgstPaise + adv.sgstPaise + bal.cgstPaise + bal.sgstPaise).toBe(order.gstPaise);
    expect(adv.reimbursementPaise + bal.reimbursementPaise).toBe(order.govtFeePaise);
  });

  it('a processed refund is never turned back by a later "failed" event', async () => {
    const r = await h.db.refund.findFirstOrThrow({ where: { status: 'PROCESSED', razorpayRefundId: { not: null } }, select: { id: true, razorpayRefundId: true, payment: { select: { refundedPaise: true } } } });
    await webhook('refund.failed', { refund: { entity: { id: r.razorpayRefundId, payment_id: 'pay_x', amount: 1, status: 'failed' } } });
    const after = await h.db.refund.findUniqueOrThrow({ where: { id: r.id }, select: { status: true, payment: { select: { refundedPaise: true } } } });
    expect(after.status).toBe('PROCESSED');
    expect(after.payment.refundedPaise).toBe(r.payment.refundedPaise);
  });

  it('the same signed webhook body sent again under a new event id is a duplicate', async () => {
    const payload = { payment: { entity: { id: 'pay_dupbody1234', order_id: 'order_dupbody1234', amount: 100, currency: 'INR', status: 'failed', method: 'upi', error_code: 'BAD_REQUEST_ERROR' } } };
    expect((await webhook('payment.failed', payload, { eventId: 'evt_first_one' })).json()).toEqual({ status: 'ok' });
    expect((await webhook('payment.failed', payload, { eventId: 'evt_second_one' })).json()).toEqual({ status: 'duplicate' });
  });

  it('the dashboard: billed today = invoices minus credit notes issued today', async () => {
    const inv = await h.db.invoice.aggregate({ _sum: { totalPaise: true } });
    const cn = await h.db.creditNote.aggregate({ _sum: { totalPaise: true } });
    expect(await h.db.creditNote.count()).toBeGreaterThan(0);
    const d = (await h.call('GET', '/api/admin/dashboard', { cookie: admin.cookie })).json();
    const net = (inv._sum.totalPaise ?? 0) - (cn._sum.totalPaise ?? 0);
    expect(d.today.billedPaise).toBe(net);
    expect(d.days.at(-1).billedPaise).toBe(net);
  });
});

describe('the transactions list', () => {
  const list = async (q = '', cookie = admin.cookie) => h.call('GET', `/api/admin/transactions${q ? `?${q}` : ''}`, { cookie });
  type Row = { id: string; type: string; status: string; amountPaise: number; caseNo: string; reference: string | null; invoiceNo: string | null; at: string };

  it('every payment and refund once, newest first, page by page; totals from the database', async () => {
    const seen: Row[] = [];
    let cursor = '';
    do {
      const r = (await list(`limit=7${cursor ? `&cursor=${cursor}` : ''}`)).json();
      seen.push(...r.items);
      cursor = r.nextCursor ?? '';
    } while (cursor);
    const payments = await h.db.payment.count({ where: { status: { notIn: ['CREATED', 'AUTHORIZED'] } } });
    const refunds = await h.db.refund.count();
    expect(refunds).toBeGreaterThan(0);
    expect(seen).toHaveLength(payments + refunds);
    expect(new Set(seen.map((r) => r.id)).size).toBe(seen.length);
    expect(seen.map((r) => r.at)).toEqual([...seen.map((r) => r.at)].sort().reverse());

    const { totals } = (await list()).json();
    const got = await h.db.payment.aggregate({ where: { status: { in: ['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'] } }, _sum: { amountPaise: true } });
    const back = await h.db.refund.aggregate({ where: { status: 'PROCESSED' }, _sum: { amountPaise: true } });
    expect(totals.receivedPaise).toBe(got._sum.amountPaise);
    expect(totals.refundedPaise).toBe(back._sum.amountPaise);
    expect(totals.netPaise).toBe(totals.receivedPaise - totals.refundedPaise);
    expect(JSON.stringify(seen)).not.toMatch(/9876543210|Priya|reason/i);
  });

  it('filters by kind, dates and search; admin only', async () => {
    const kinds = async (t: string) => [...new Set((await list(`type=${t}&limit=100`)).json().items.map((r: Row) => (r.type === 'REFUND' ? 'REFUND' : r.status)))];
    expect(await kinds('refund')).toEqual(['REFUND']);
    expect((await kinds('paid')).every((s) => ['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(s as string))).toBe(true);
    expect((await kinds('unfinished')).every((s) => s === 'CREATED' || s === 'AUTHORIZED')).toBe(true);

    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    expect((await list(`from=${today}&to=${today}`)).json().items.length).toBeGreaterThan(0);
    expect((await list('from=2020-01-01&to=2020-12-31')).json()).toMatchObject({ items: [], totals: { receivedPaise: 0, netPaise: 0 } });
    expect((await list('from=2026-12-31&to=2026-12-01')).statusCode).toBe(400);

    const p = await h.db.payment.findFirstOrThrow({ where: { invoice: { isNot: null }, refunds: { some: { razorpayRefundId: { not: null } } } }, select: { id: true, razorpayPaymentId: true, invoice: { select: { invoiceNo: true } }, refunds: { where: { razorpayRefundId: { not: null } }, take: 1, select: { id: true, razorpayRefundId: true } }, order: { select: { caseNumber: true } } } });
    const ids = async (q: string) => (await list(`limit=100&q=${encodeURIComponent(q)}`)).json().items.map((r: Row) => r.id);
    for (const q of [p.razorpayPaymentId!, p.invoice!.invoiceNo, `NS-${p.order.caseNumber}`, '98765 43210']) expect(await ids(q), q).toContain(p.id);
    expect(await ids(p.refunds[0]!.razorpayRefundId!)).toEqual(expect.arrayContaining([p.id, p.refunds[0]!.id]));
    expect(await ids('pay_doesNotExist1')).toEqual([]);
    expect(await ids('9000000000')).toEqual([]);

    expect((await list('', priya)).statusCode).toBe(403);
  });

  it('the CSV has every row of the same filter, refunds as minus, tax from the invoice; audited without the search text', async () => {
    const csv = async (q = '', cookie = admin.cookie) => h.call('GET', `/api/admin/transactions/export${q ? `?${q}` : ''}`, { cookie });
    const res = await csv();
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe('attachment; filename="transactions.csv"');
    expect(res.body.startsWith('\uFEFFDate,Time (IST),Case,Type,Status,Amount (Rs)')).toBe(true);
    const lines = res.body.trimEnd().split('\r\n').slice(1).map((l: string) => l.split(','));
    const payments = await h.db.payment.count({ where: { status: { notIn: ['CREATED', 'AUTHORIZED'] } } });
    expect(lines).toHaveLength(payments + (await h.db.refund.count()));
    // adds up to the totals on the screen
    const { totals } = (await list()).json();
    const net = lines.filter((l: string[]) => /^Received|^Refunded$/.test(l[4]!.replace(/"/g, ''))).reduce((n: number, l: string[]) => n + Math.round(Number(l.find((x) => /^-?\d+\.\d\d$/.test(x))) * 100), 0);
    expect(net).toBe(totals.netPaise);

    const cn = await h.db.creditNote.findFirstOrThrow({ select: { creditNoteNo: true, totalPaise: true } });
    const row = lines.find((l: string[]) => l.includes(cn.creditNoteNo))!;
    expect(row[3]).toBe('Refund');
    expect(row[5]).toBe((-cn.totalPaise / 100).toFixed(2));
    expect(res.body).not.toMatch(/9876543210|Priya/);

    expect((await csv(`type=refund&q=${encodeURIComponent('98765 43210')}`)).statusCode).toBe(200);
    const audits = await h.db.auditLog.findMany({ where: { action: 'TRANSACTIONS_EXPORTED' }, select: { metadata: true } });
    expect(audits).toHaveLength(2);
    expect(JSON.stringify(audits)).not.toContain('98765');
    expect((await csv('', priya)).statusCode).toBe(403);
  });
});
