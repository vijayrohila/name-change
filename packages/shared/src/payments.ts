import { z } from 'zod';
import { uuidSchema } from './fields.js';
import type { OrderStateName } from './orders.js';

export const PAYMENT_KINDS = ['FULL', 'ADVANCE', 'BALANCE'] as const;
export type PaymentKindName = (typeof PAYMENT_KINDS)[number];

export interface PaymentOptions {
  /** pay everything now (unpaid order) */
  fullPaise: number | null;
  /** 50% now, rest later (plans that allow it) */
  advancePaise: number | null;
  /** what is left after an advance */
  balancePaise: number | null;
}

/**
 * What the customer can pay right now. Used by the API (the only place amounts are decided) and
 * by the website to show the same buttons. Integer paise; the advance rounds up.
 */
export function paymentOptions(o: { state: OrderStateName; totalPaise: number; paidPaise: number; allowsPartialPayment: boolean }): PaymentOptions {
  const none: PaymentOptions = { fullPaise: null, advancePaise: null, balancePaise: null };
  if (o.state === 'PAYMENT_PENDING' && o.paidPaise === 0 && o.totalPaise > 0) {
    const advance = Math.ceil(o.totalPaise / 2);
    return { ...none, fullPaise: o.totalPaise, advancePaise: o.allowsPartialPayment && advance < o.totalPaise ? advance : null };
  }
  if ((o.state === 'IN_PROGRESS' || o.state === 'ON_HOLD') && o.paidPaise < o.totalPaise) {
    return { ...none, balancePaise: o.totalPaise - o.paidPaise };
  }
  return none;
}

export function amountFor(kind: PaymentKindName, options: PaymentOptions): number | null {
  return kind === 'FULL' ? options.fullPaise : kind === 'ADVANCE' ? options.advancePaise : options.balancePaise;
}

// ───────────── request bodies ─────────────

export const createPaymentSchema = z.strictObject({
  kind: z.enum(PAYMENT_KINDS),
  /** one per checkout attempt (the browser makes it); a repeated request returns the same checkout */
  idempotencyKey: uuidSchema,
});
export type CreatePayment = z.infer<typeof createPaymentSchema>;

/** What Razorpay Checkout hands the browser after a successful payment. */
export const verifyPaymentSchema = z.strictObject({
  razorpayOrderId: z.string().regex(/^order_[A-Za-z0-9]{6,40}$/),
  razorpayPaymentId: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/),
  razorpaySignature: z.string().regex(/^[a-f0-9]{64}$/),
});
export type VerifyPayment = z.infer<typeof verifyPaymentSchema>;

export const refundSchema = z.strictObject({
  amountPaise: z.number().int().min(100, 'At least ₹1'),
  reason: z.string().trim().min(3).max(300),
});
export type RefundRequest = z.infer<typeof refundSchema>;

/** GSTR-1 export period: whole months, "YYYY-MM"; up to 3 months (a quarter). */
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
export const gstr1QuerySchema = z
  .strictObject({ from: monthSchema, to: monthSchema })
  .refine((q) => q.to >= q.from, { message: 'The end month is before the start month', path: ['to'] })
  .refine((q) => {
    const n = (s: string) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7));
    return n(q.to) - n(q.from) <= 2;
  }, { message: 'At most 3 months', path: ['to'] });
export type Gstr1Query = z.infer<typeof gstr1QuerySchema>;
export const GSTR1_SECTION_NAMES = ['b2cs', 'b2cl', 'cdnur', 'hsn', 'docs'] as const;

/** Admin: check one India day's payments against Razorpay now ("YYYY-MM-DD", not in the future). */
export const reconcileRunSchema = z.strictObject({ day: z.iso.date() });
export type ReconcileRun = z.infer<typeof reconcileRunSchema>;
export const reconcileListQuerySchema = z.strictObject({ limit: z.coerce.number().int().min(1).max(90).default(30) });
export type ReconcileListQuery = z.infer<typeof reconcileListQuerySchema>;

// ───────────── Admin: transactions ─────────────

/** paid = money received, unfinished = checkout opened but not paid; no type = everything except unfinished */
export const TRANSACTION_TYPES = ['paid', 'refund', 'failed', 'unfinished'] as const;
const transactionFilters = {
  type: z.enum(TRANSACTION_TYPES).optional(),
  /** India-time days, both included */
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  /** a Razorpay ID (pay_, order_, rfnd_), an invoice number, a case number, or the customer's exact mobile or email */
  q: z.string().trim().min(1).max(254).optional(),
};
const datesInOrder = (v: { from?: string; to?: string }) => !v.from || !v.to || v.from <= v.to;
const DATES_WRONG = { path: ['to'], message: 'The end date is before the start date' };
export const transactionQuerySchema = z
  .strictObject({ ...transactionFilters, cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) })
  .refine(datesInOrder, DATES_WRONG);
/** The same filters as a CSV file (no pages). */
export const transactionExportSchema = z.strictObject(transactionFilters).refine(datesInOrder, DATES_WRONG);
export type TransactionFilters = z.infer<typeof transactionExportSchema>;
export type TransactionQuery = z.infer<typeof transactionQuerySchema>;
