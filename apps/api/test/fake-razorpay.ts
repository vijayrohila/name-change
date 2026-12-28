import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** A stand-in for api.razorpay.com that checks Basic auth like the real one. */
export class FakeRazorpay {
  readonly orders = new Map<string, { id: string; amount: number; currency: string; receipt: string; notes: Record<string, string>; payment_capture: boolean }>();
  readonly payments = new Map<string, { id: string; order_id: string; amount: number; currency: string; status: string; method: string; amount_refunded: number; created_at: number }>();
  readonly refunds: { id: string; payment_id: string; amount: number; notes: Record<string, string>; status: string; created_at?: number }[] = [];
  refundMode: 'processed' | 'pending' | 'refuse' = 'processed';
  badAuth = 0;
  private server: Server | null = null;

  constructor(
    readonly keyId: string,
    readonly keySecret: string,
  ) {}

  start(): Promise<string> {
    this.server = createServer((req, res) => {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        const send = (status: number, body: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(body));
        };
        if (req.headers.authorization !== `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`) {
          this.badAuth++;
          return send(401, { error: { code: 'BAD_REQUEST_ERROR', description: 'auth' } });
        }
        const body = raw ? JSON.parse(raw) : {};
        const url = req.url ?? '';
        let m: RegExpMatchArray | null;
        if (req.method === 'POST' && url === '/v1/orders') {
          const o = { id: `order_${randomBytes(7).toString('hex')}`, ...body, status: 'created' };
          this.orders.set(o.id, o);
          return send(200, o);
        }
        if (req.method === 'GET' && url.startsWith('/v1/refunds?')) {
          const q = new URL(url, 'http://x').searchParams;
          const from = Number(q.get('from')), to = Number(q.get('to')), count = Number(q.get('count')), skip = Number(q.get('skip'));
          const items = this.refunds.filter((r) => (r.created_at ?? 0) >= from && (r.created_at ?? 0) <= to);
          return send(200, { entity: 'collection', count: items.slice(skip, skip + count).length, items: items.slice(skip, skip + count) });
        }
        if (req.method === 'GET' && url.startsWith('/v1/payments?')) {
          const q = new URL(url, 'http://x').searchParams;
          const from = Number(q.get('from')), to = Number(q.get('to')), count = Number(q.get('count')), skip = Number(q.get('skip'));
          const items = [...this.payments.values()].filter((p) => p.created_at >= from && p.created_at <= to).sort((a, b) => b.created_at - a.created_at);
          return send(200, { entity: 'collection', count: items.slice(skip, skip + count).length, items: items.slice(skip, skip + count) });
        }
        if (req.method === 'GET' && (m = url.match(/^\/v1\/payments\/(pay_\w+)$/))) {
          const p = this.payments.get(m[1]!);
          return p ? send(200, p) : send(400, { error: { code: 'BAD_REQUEST_ERROR' } });
        }
        if (req.method === 'POST' && (m = url.match(/^\/v1\/payments\/(pay_\w+)\/capture$/))) {
          const p = this.payments.get(m[1]!)!;
          p.status = 'captured';
          return send(200, p);
        }
        if (req.method === 'POST' && (m = url.match(/^\/v1\/payments\/(pay_\w+)\/refund$/))) {
          if (this.refundMode === 'refuse') return send(400, { error: { code: 'BAD_REQUEST_ERROR' } });
          const r = { id: `rfnd_${randomBytes(7).toString('hex')}`, payment_id: m[1]!, amount: body.amount, notes: body.notes, status: this.refundMode, created_at: Math.floor(Date.now() / 1000) };
          this.refunds.push(r);
          const paid = this.payments.get(m[1]!);
          if (paid) paid.amount_refunded += body.amount;
          return send(200, r);
        }
        send(404, { error: { code: 'NOT_FOUND' } });
      });
    });
    return new Promise((resolve) => this.server!.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`)));
  }

  /** The customer pays on Razorpay's page; returns what Checkout hands the browser. */
  customerPays(razorpayOrderId: string, status = 'captured', amount?: number) {
    const o = this.orders.get(razorpayOrderId)!;
    const id = `pay_${randomBytes(7).toString('hex')}`;
    this.payments.set(id, { id, order_id: o.id, amount: amount ?? o.amount, currency: 'INR', status, method: 'upi', amount_refunded: 0, created_at: Math.floor(Date.now() / 1000) });
    const sig = createHmac('sha256', this.keySecret).update(`${o.id}|${id}`).digest('hex');
    return { razorpayOrderId: o.id, razorpayPaymentId: id, razorpaySignature: sig };
  }

  close(): void {
    this.server?.close();
  }
}
