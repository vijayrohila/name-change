import { compareDay, compareFetched, istDay, istYesterday, type OurPayment, type TheirPayment } from './reconciliation.js';

const their = (id: string, order: string | null, over: Partial<TheirPayment> = {}): TheirPayment => ({ id, order_id: order, amount: 825_882, currency: 'INR', status: 'captured', method: 'upi', amount_refunded: 0, ...over });
const our = (id: string, order: string, pay: string | null, over: Partial<OurPayment> = {}): OurPayment => ({ id, orderId: `o-${id}`, razorpayOrderId: order, razorpayPaymentId: pay, status: pay ? 'CAPTURED' : 'CREATED', amountPaise: 825_882, refundedPaise: 0, ...over });

describe('daily payment check', () => {
  it('matching payments give no issues; failed tries are ignored', () => {
    const r = compareDay([their('pay_1', 'order_1'), their('pay_x', 'order_2', { status: 'failed' })], [our('a', 'order_1', 'pay_1'), our('b', 'order_2', null)]);
    expect(r).toEqual({ issues: [], repairs: [], verify: [] });
  });

  it('captured there but not recorded here is a repair (also when our row says FAILED)', () => {
    const t1 = their('pay_2', 'order_2');
    const t2 = their('pay_3', 'order_3');
    const r = compareDay([t1, t2], [our('b', 'order_2', null), our('c', 'order_3', null, { status: 'FAILED' })]);
    expect(r.repairs).toEqual([t1, t2]);
    expect(r.issues).toEqual([]);
  });

  it('reports amount, refund and status differences on the same payment', () => {
    const r = compareDay(
      [their('pay_1', 'order_1', { amount: 100 }), their('pay_2', 'order_2', { amount_refunded: 50_000, status: 'refunded' }), their('pay_3', 'order_3')],
      [our('a', 'order_1', 'pay_1'), our('b', 'order_2', 'pay_2', { refundedPaise: 0 }), our('c', 'order_3', 'pay_3', { status: 'FAILED' })],
    );
    expect(r.issues.map((i) => [i.kind, i.razorpayPaymentId])).toEqual([
      ['AMOUNT_MISMATCH', 'pay_1'],
      ['REFUND_MISMATCH', 'pay_2'],
      ['STATUS_MISMATCH', 'pay_3'],
    ]);
    expect(r.issues[1]).toMatchObject({ amountPaise: 0, theirAmountPaise: 50_000 });
  });

  it('money held but not captured, a second payment on a paid order, and a payment on an order that is not ours', () => {
    const r = compareDay(
      [their('pay_9', 'order_1', { status: 'authorized' }), their('pay_8', 'order_1'), their('pay_7', 'order_zz')],
      [our('a', 'order_1', 'pay_1')],
    );
    expect(r.issues.map((i) => i.kind)).toEqual(['NOT_CAPTURED', 'SECOND_PAYMENT', 'UNKNOWN_PAYMENT']);
    expect(r.repairs).toEqual([]);
    expect(r.verify.map((o) => o.id)).toEqual(['a']); // pay_1 itself was not in the day's list
  });

  it('a payment fetched on its own: not captured there but paid here is reported', () => {
    expect(compareFetched(their('pay_1', 'order_1', { status: 'failed' }), our('a', 'order_1', 'pay_1')).map((i) => i.kind)).toEqual(['NOT_PAID_THERE']);
    expect(compareFetched(their('pay_1', 'order_1'), our('a', 'order_1', 'pay_1'))).toEqual([]);
  });

  it('India days', () => {
    const d = istDay('2026-12-26');
    expect(d.start.toISOString()).toBe('2026-12-25T18:30:00.000Z');
    expect(d.end.toISOString()).toBe('2026-12-26T18:30:00.000Z');
    expect(istYesterday(new Date('2026-12-26T19:00:00Z'))).toBe('2026-12-26'); // 00:30 on the 27th in India
    expect(istYesterday(new Date('2026-12-26T17:00:00Z'))).toBe('2026-12-25');
    expect(() => istDay('26-12-2026')).toThrow();
  });
});
