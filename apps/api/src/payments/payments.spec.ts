import { amountFor, paymentOptions } from '@naamsaathi/shared';
import { createHmac } from 'node:crypto';
import { checkoutSignatureValid, RazorpayClient, RazorpayError, webhookSignatureValid } from './razorpay.client.js';

describe('paymentOptions', () => {
  const base = { state: 'PAYMENT_PENDING' as const, totalPaise: 825_883, paidPaise: 0, allowsPartialPayment: true };

  it('unpaid order: full, or a 50% advance rounded up when the plan allows it', () => {
    expect(paymentOptions(base)).toEqual({ fullPaise: 825_883, advancePaise: 412_942, balancePaise: null });
    expect(paymentOptions({ ...base, allowsPartialPayment: false }).advancePaise).toBeNull();
  });

  it('after the advance only the balance can be paid; nothing once fully paid or closed', () => {
    expect(paymentOptions({ ...base, state: 'IN_PROGRESS', paidPaise: 412_942 })).toEqual({ fullPaise: null, advancePaise: null, balancePaise: 412_941 });
    expect(paymentOptions({ ...base, state: 'IN_PROGRESS', paidPaise: 825_883 }).balancePaise).toBeNull();
    expect(paymentOptions({ ...base, state: 'CANCELLED' })).toEqual({ fullPaise: null, advancePaise: null, balancePaise: null });
    expect(amountFor('BALANCE', paymentOptions(base))).toBeNull();
  });
});

describe('Razorpay signatures', () => {
  const sign = (data: string | Buffer, secret: string) => createHmac('sha256', secret).update(data).digest('hex');

  it('checkout: HMAC of "order_id|payment_id" with the key secret', () => {
    const sig = sign('order_ABC123|pay_XYZ789', 'key-secret');
    expect(checkoutSignatureValid('order_ABC123', 'pay_XYZ789', sig, 'key-secret')).toBe(true);
    expect(checkoutSignatureValid('order_ABC123', 'pay_OTHER1', sig, 'key-secret')).toBe(false);
    expect(checkoutSignatureValid('order_ABC123', 'pay_XYZ789', sig, 'webhook-secret')).toBe(false);
    expect(checkoutSignatureValid('order_ABC123', 'pay_XYZ789', 'not-hex', 'key-secret')).toBe(false);
  });

  it('webhook: HMAC of the exact raw bytes; re-serialised JSON fails', () => {
    const raw = Buffer.from('{"event":"payment.captured",  "payload":{}}');
    const sig = sign(raw, 'webhook-secret');
    expect(webhookSignatureValid(raw, sig, 'webhook-secret')).toBe(true);
    expect(webhookSignatureValid(Buffer.from(JSON.stringify(JSON.parse(raw.toString()))), sig, 'webhook-secret')).toBe(false);
  });
});

describe('RazorpayClient', () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fakeFetch = (status: number, json: unknown) =>
    (async (url: URL, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
  const cfg = { keyId: 'rzp_test_abc', keySecret: 's3cret-key', baseUrl: 'https://api.razorpay.com' };

  it('creates an order in paise with basic auth and auto-capture', async () => {
    const c = new RazorpayClient(cfg, fakeFetch(200, { id: 'order_1', amount: 100, currency: 'INR', status: 'created' }));
    await c.createOrder(825_882, 'NS-1001-ab12cd34', { orderId: 'o1', kind: 'FULL' });
    const last = calls.at(-1)!;
    expect(last.url).toBe('https://api.razorpay.com/v1/orders');
    expect((last.init.headers as Record<string, string>)['authorization']).toBe(`Basic ${Buffer.from('rzp_test_abc:s3cret-key').toString('base64')}`);
    expect(JSON.parse(String(last.init.body))).toEqual({ amount: 825_882, currency: 'INR', receipt: 'NS-1001-ab12cd34', notes: { orderId: 'o1', kind: 'FULL' }, payment_capture: true });
    expect(last.init.signal).toBeDefined();
  });

  it('reports only the error code, never the response body', async () => {
    const c = new RazorpayClient(cfg, fakeFetch(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'contact 9876543210 invalid' } }));
    const err = await c.fetchPayment('pay_ABCDEF12').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RazorpayError);
    expect((err as RazorpayError).code).toBe('BAD_REQUEST_ERROR');
    expect((err as Error).message).not.toContain('9876543210');
  });

  it('refuses ids that could change the request path', async () => {
    const c = new RazorpayClient(cfg, fakeFetch(200, {}));
    await expect(c.fetchPayment('pay_1/../../v1/orders')).rejects.toThrow('Invalid Razorpay payment id');
  });
});
