import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Minimal Razorpay REST client (orders, payments, capture, refunds). Plain fetch with a timeout
 * instead of the SDK: four calls, no extra dependency. Errors carry Razorpay's error code only,
 * never request or response bodies (they can hold contact details).
 */

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  baseUrl: string;
}

export interface RzpOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
}

export interface RzpPayment {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  /** created | authorized | captured | refunded | failed */
  status: string;
  method: string | null;
  error_code?: string | null;
  amount_refunded?: number;
  /** unix seconds */
  created_at?: number;
}

export interface RzpRefund {
  id: string;
  payment_id: string;
  amount: number;
  /** pending | processed | failed */
  status: string;
  notes?: Record<string, string> | unknown[];
}

export class RazorpayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
  ) {
    super(`Razorpay request failed (${status}${code ? ` ${code}` : ''})`);
    this.name = 'RazorpayError';
  }
}

const PAYMENT_ID_RX = /^pay_[A-Za-z0-9]{6,40}$/;
const TIMEOUT_MS = 10_000;

export class RazorpayClient {
  private readonly auth: string;

  constructor(
    private readonly cfg: RazorpayConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.auth = `Basic ${Buffer.from(`${cfg.keyId}:${cfg.keySecret}`).toString('base64')}`;
  }

  get keyId(): string {
    return this.cfg.keyId;
  }

  /** Amount in paise. `receipt` is our short reference; notes hold IDs only, never personal data. */
  createOrder(amountPaise: number, receipt: string, notes: Record<string, string>): Promise<RzpOrder> {
    return this.request('POST', '/v1/orders', { amount: amountPaise, currency: 'INR', receipt, notes, payment_capture: true });
  }

  async fetchPayment(paymentId: string): Promise<RzpPayment> {
    return this.request('GET', `/v1/payments/${this.paymentId(paymentId)}`);
  }

  /** Payments created in [from, to] (unix seconds), newest first, up to 100 per page. */
  async listPayments(fromSec: number, toSec: number, skip: number, count = 100): Promise<RzpPayment[]> {
    const q = new URLSearchParams({ from: String(Math.floor(fromSec)), to: String(Math.floor(toSec)), count: String(count), skip: String(skip) });
    const r = await this.request<{ items?: RzpPayment[] }>('GET', `/v1/payments?${q}`);
    return Array.isArray(r.items) ? r.items : [];
  }

  /** Refunds created in [from, to] (unix seconds), up to 100 per page. */
  async listRefunds(fromSec: number, toSec: number, skip: number, count = 100): Promise<RzpRefund[]> {
    const q = new URLSearchParams({ from: String(Math.floor(fromSec)), to: String(Math.floor(toSec)), count: String(count), skip: String(skip) });
    const r = await this.request<{ items?: RzpRefund[] }>('GET', `/v1/refunds?${q}`);
    return Array.isArray(r.items) ? r.items : [];
  }

  /** Only needed if a payment stops at "authorized" (auto-capture is requested on every order). */
  async capture(paymentId: string, amountPaise: number): Promise<RzpPayment> {
    return this.request('POST', `/v1/payments/${this.paymentId(paymentId)}/capture`, { amount: amountPaise, currency: 'INR' });
  }

  async refund(paymentId: string, amountPaise: number, notes: Record<string, string>): Promise<RzpRefund> {
    return this.request('POST', `/v1/payments/${this.paymentId(paymentId)}/refund`, { amount: amountPaise, notes });
  }

  private paymentId(id: string): string {
    if (!PAYMENT_ID_RX.test(id)) throw new Error('Invalid Razorpay payment id');
    return id;
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await this.fetchFn(new URL(path, this.cfg.baseUrl), {
      method,
      headers: { authorization: this.auth, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => null)) as { error?: { code?: unknown } } | null;
    if (!res.ok) {
      const code = typeof json?.error?.code === 'string' ? json.error.code.slice(0, 60) : null;
      throw new RazorpayError(res.status, code);
    }
    return json as T;
  }
}

function hmacMatches(data: string | Buffer, signature: string, secret: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(data).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

/** Checkout callback: HMAC-SHA256("<our razorpay order id>|<payment id>") with the API key secret. */
export function checkoutSignatureValid(razorpayOrderId: string, razorpayPaymentId: string, signature: string, keySecret: string): boolean {
  return hmacMatches(`${razorpayOrderId}|${razorpayPaymentId}`, signature, keySecret);
}

/** Webhook: HMAC-SHA256 of the RAW request body with the webhook secret (never the re-serialised JSON). */
export function webhookSignatureValid(rawBody: Buffer, signature: string, webhookSecret: string): boolean {
  return hmacMatches(rawBody, signature, webhookSecret);
}
