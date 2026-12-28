/**
 * Daily check of our payment records against Razorpay's (pure part; the service fetches and saves).
 *
 * For every payment Razorpay has for the day:
 *  - captured there but not recorded here (a missed webhook and a closed browser) → repaired
 *    through the normal capture path, which is idempotent and keeps invoices consecutive;
 *  - amounts, refunded amounts or status that disagree, money held but never captured, a second
 *    payment on one of our orders, or a payment on an order that is not ours → reported.
 * And for every payment we hold as paid that Razorpay did not list for the day → checked one by one.
 * Only IDs, amounts and kinds are kept: never Razorpay's customer contact fields.
 */

export interface TheirPayment {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  /** created | authorized | captured | refunded | failed */
  status: string;
  method: string | null;
  amount_refunded?: number;
  created_at?: number;
}

export interface OurPayment {
  id: string;
  orderId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  status: 'CREATED' | 'AUTHORIZED' | 'CAPTURED' | 'FAILED' | 'PARTIALLY_REFUNDED' | 'REFUNDED';
  amountPaise: number;
  refundedPaise: number;
}

export type IssueKind =
  | 'MISSED_CAPTURE' // repaired: captured at Razorpay, now recorded here
  | 'UNKNOWN_PAYMENT' // captured at Razorpay on an order we never created
  | 'AMOUNT_MISMATCH'
  | 'REFUND_MISMATCH'
  | 'STATUS_MISMATCH' // paid there, not paid here (and not repairable)
  | 'NOT_CAPTURED' // authorized (money held) but never captured
  | 'SECOND_PAYMENT' // another captured payment on an order already paid: refund it
  | 'NOT_PAID_THERE' // paid here, not captured at Razorpay
  | 'REFUND_UNKNOWN' // a refund made at Razorpay (e.g. from its dashboard) that we have no record of
  | 'REFUND_STUCK'; // our refund still waiting for Razorpay's answer after 2 days

export interface Issue {
  kind: IssueKind;
  razorpayPaymentId: string;
  razorpayOrderId: string | null;
  paymentId?: string;
  orderId?: string;
  amountPaise?: number;
  theirAmountPaise?: number;
  /** set by the service for MISSED_CAPTURE: whether the repair took */
  resolved?: boolean;
}

const PAID_THERE = new Set(['captured', 'refunded']);
const PAID_HERE = new Set<OurPayment['status']>(['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED']);
export const isPaidHere = (s: OurPayment['status']) => PAID_HERE.has(s);

/** Compares one payment Razorpay has with our row for it (when we have one with that payment id). */
function compareMatched(t: TheirPayment, o: OurPayment): Issue[] {
  const base = { razorpayPaymentId: t.id, razorpayOrderId: t.order_id, paymentId: o.id, orderId: o.orderId };
  const paid = PAID_THERE.has(t.status);
  if (!paid) return isPaidHere(o.status) ? [{ kind: 'NOT_PAID_THERE', ...base, amountPaise: o.amountPaise }] : [];
  const out: Issue[] = [];
  if (!isPaidHere(o.status)) out.push({ kind: 'STATUS_MISMATCH', ...base, amountPaise: o.amountPaise, theirAmountPaise: t.amount });
  if (t.amount !== o.amountPaise || t.currency !== 'INR') out.push({ kind: 'AMOUNT_MISMATCH', ...base, amountPaise: o.amountPaise, theirAmountPaise: t.amount });
  if ((t.amount_refunded ?? 0) !== o.refundedPaise) out.push({ kind: 'REFUND_MISMATCH', ...base, amountPaise: o.refundedPaise, theirAmountPaise: t.amount_refunded ?? 0 });
  return out;
}

export interface Comparison {
  issues: Issue[];
  /** captured at Razorpay, not recorded here: replay through the capture path */
  repairs: TheirPayment[];
  /** paid here but not in Razorpay's list for the day: fetch these one by one */
  verify: OurPayment[];
}

/**
 * `ours` must hold every row whose Razorpay order or payment id appears in `theirs`, plus the
 * rows paid here around the day (for the reverse check).
 */
export function compareDay(theirs: TheirPayment[], ours: OurPayment[]): Comparison {
  const byPay = new Map(ours.filter((o) => o.razorpayPaymentId).map((o) => [o.razorpayPaymentId!, o]));
  const byOrder = new Map(ours.map((o) => [o.razorpayOrderId, o]));
  const r: Comparison = { issues: [], repairs: [], verify: [] };

  for (const t of theirs) {
    const own = byPay.get(t.id);
    if (own) {
      r.issues.push(...compareMatched(t, own));
      continue;
    }
    const onOrder = t.order_id ? byOrder.get(t.order_id) : undefined;
    if (t.status === 'authorized') {
      r.issues.push({ kind: 'NOT_CAPTURED', razorpayPaymentId: t.id, razorpayOrderId: t.order_id, paymentId: onOrder?.id, orderId: onOrder?.orderId, theirAmountPaise: t.amount });
      continue;
    }
    if (!PAID_THERE.has(t.status)) continue; // failed or abandoned tries: nothing to do
    if (!onOrder) {
      r.issues.push({ kind: 'UNKNOWN_PAYMENT', razorpayPaymentId: t.id, razorpayOrderId: t.order_id, theirAmountPaise: t.amount });
    } else if (onOrder.razorpayPaymentId && isPaidHere(onOrder.status)) {
      r.issues.push({ kind: 'SECOND_PAYMENT', razorpayPaymentId: t.id, razorpayOrderId: t.order_id, paymentId: onOrder.id, orderId: onOrder.orderId, theirAmountPaise: t.amount });
    } else if (t.status === 'captured' && !((t.amount_refunded ?? 0) > 0)) {
      r.repairs.push(t); // money that is still with us: record it like the webhook would
    } else {
      // captured and (partly) refunded at Razorpay before we ever recorded it: a person decides
      r.issues.push({ kind: 'STATUS_MISMATCH', razorpayPaymentId: t.id, razorpayOrderId: t.order_id, paymentId: onOrder.id, orderId: onOrder.orderId, amountPaise: onOrder.amountPaise, theirAmountPaise: t.amount });
    }
  }

  const listed = new Set(theirs.map((t) => t.id));
  r.verify = ours.filter((o) => o.razorpayPaymentId && isPaidHere(o.status) && !listed.has(o.razorpayPaymentId));
  return r;
}

/** One payment fetched on its own (the reverse check). */
export const compareFetched = (t: TheirPayment, o: OurPayment): Issue[] => compareMatched(t, o);

/** The UTC instants of one India calendar day "YYYY-MM-DD": [start, end). */
export function istDay(day: string): { start: Date; end: Date } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) throw new Error('bad day');
  const start = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - 5.5 * 3_600_000);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

/** Yesterday in India time, "YYYY-MM-DD". */
export function istYesterday(now = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
}
