import { BadRequestException, Injectable } from '@nestjs/common';
import type { PaymentStatus, Prisma } from '@naamsaathi/db';
import { formatCaseNo, type TransactionFilters, type TransactionQuery } from '@naamsaathi/shared';
import { PrismaService } from '../core/prisma.service.js';
import { csv, rupees } from '../invoices/gstr1.js';
import { OrdersService } from '../orders/orders.service.js';
import { afterCursor, decodeCursor, encodeCursor } from '../portals/cursor.js';

const DAY_MS = 86_400_000;
const istStart = (day: string) => new Date(`${day}T00:00:00+05:30`);

/** Rows read at a time, and at most, for one CSV file. */
const EXPORT_PAGE = 1_000;
const EXPORT_MAX = 20_000;
const TYPE_NAME: Record<string, string> = { FULL: 'Full payment', ADVANCE: 'Advance', BALANCE: 'Balance', REFUND: 'Refund' };
const STATUS_NAME: Record<string, string> = { CREATED: 'Not completed', AUTHORIZED: 'Authorised', CAPTURED: 'Received', PARTIALLY_REFUNDED: 'Received, partly refunded', REFUNDED: 'Received, refunded', FAILED: 'Failed', PENDING: 'Refund pending', PROCESSED: 'Refunded' };

/** Money that reached us (a refund later is its own row, it does not undo the receipt). */
const RECEIVED: PaymentStatus[] = ['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'];
const STATUSES: Record<NonNullable<TransactionQuery['type']> | 'all', PaymentStatus[]> = {
  all: [...RECEIVED, 'FAILED'],
  paid: RECEIVED,
  refund: [],
  failed: ['FAILED'],
  unfinished: ['CREATED', 'AUTHORIZED'],
};

/**
 * Every payment and refund in one list, newest first: two indexed reads merged here (indexes
 * payments / refunds (created_at, id)). Case numbers and provider IDs only, no customer details.
 */
@Injectable()
export class TransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
  ) {}

  async list(q: TransactionQuery) {
    const db = this.prisma.db;
    const w = await this.where(q);
    if (!w) return { items: [], nextCursor: null, totals: { receivedPaise: 0, received: 0, refundedPaise: 0, refunds: 0, netPaise: 0 } };
    const [{ rows, nextCursor }, received, refunded] = await Promise.all([
      this.page(w, q.cursor, q.limit),
      // the totals are for the dates and search, whichever tab is open
      db.payment.aggregate({ where: { AND: [w.payments, { status: { in: RECEIVED } }] }, _sum: { amountPaise: true }, _count: { _all: true } }),
      db.refund.aggregate({ where: { AND: [w.refunds, { status: 'PROCESSED' }] }, _sum: { amountPaise: true }, _count: { _all: true } }),
    ]);
    const receivedPaise = received._sum.amountPaise ?? 0;
    const refundedPaise = refunded._sum.amountPaise ?? 0;
    return {
      items: rows.map(({ order: o, createdAt, invoice, ...r }) => ({ ...r, invoiceNo: invoice?.invoiceNo ?? null, orderId: o.id, caseNo: formatCaseNo(o.caseNumber), at: createdAt })),
      nextCursor,
      totals: { receivedPaise, received: received._count._all, refundedPaise, refunds: refunded._count._all, netPaise: receivedPaise - refundedPaise },
    };
  }

  /**
   * The same rows as a CSV for the accountant: refunds are negative, tax comes from the GST invoice
   * or credit note. Read page by page. Audited (never the search text: it can be a mobile number).
   */
  async export(admin: { id: string }, q: TransactionFilters): Promise<string> {
    const db = this.prisma.db;
    const w = await this.where(q);
    const lines: string[][] = [];
    for (let cursor: string | undefined; w; ) {
      const { rows, nextCursor } = await this.page(w, cursor, EXPORT_PAGE);
      const refundIds = rows.filter((r) => r.type === 'REFUND').map((r) => r.id);
      const notes = refundIds.length ? await db.creditNote.findMany({ where: { refundId: { in: refundIds } }, select: { refundId: true, creditNoteNo: true, taxablePaise: true, cgstPaise: true, sgstPaise: true, igstPaise: true } }) : [];
      const noteOf = new Map(notes.map((n) => [n.refundId, n]));
      for (const r of rows) {
        const refund = r.type === 'REFUND';
        const tax = refund ? noteOf.get(r.id) : r.invoice;
        const money = (paise: number | undefined) => (paise === undefined ? '' : rupees(refund ? -paise : paise));
        const ist = new Date(r.createdAt.getTime() + 5.5 * 3_600_000).toISOString();
        lines.push([
          ist.slice(0, 10),
          ist.slice(11, 16),
          formatCaseNo(r.order.caseNumber),
          TYPE_NAME[r.kind] ?? r.kind,
          STATUS_NAME[r.status] ?? r.status,
          money(r.amountPaise),
          r.method ?? '',
          r.reference ?? '',
          r.invoice?.invoiceNo ?? '',
          noteOf.get(r.id)?.creditNoteNo ?? '',
          money(tax?.taxablePaise),
          money(tax?.cgstPaise),
          money(tax?.sgstPaise),
          money(tax?.igstPaise),
        ]);
      }
      if (!nextCursor) break;
      if (lines.length >= EXPORT_MAX) throw new BadRequestException({ code: 'TOO_MANY_ROWS', message: `More than ${EXPORT_MAX} rows. Choose shorter dates.` });
      cursor = nextCursor;
    }
    await db.auditLog.create({
      data: { actorId: admin.id, actorRole: 'ADMIN', action: 'TRANSACTIONS_EXPORTED', entity: 'report', entityId: 'transactions', metadata: { type: q.type ?? 'all', from: q.from ?? null, to: q.to ?? null, searched: Boolean(q.q), rows: lines.length } },
      select: { id: true },
    });
    return csv(['Date', 'Time (IST)', 'Case', 'Type', 'Status', 'Amount (Rs)', 'Method', 'Razorpay reference', 'Invoice no.', 'Credit note no.', 'Taxable value (Rs)', 'CGST (Rs)', 'SGST (Rs)', 'IGST (Rs)'], lines);
  }

  /** The filters as WHERE clauses; null = nothing can match. */
  private async where(q: TransactionFilters) {
    const search = await this.search(q.q);
    if (!search) return null;
    const between = (q.from || q.to) && { createdAt: { ...(q.from && { gte: istStart(q.from) }), ...(q.to && { lt: new Date(istStart(q.to).getTime() + DAY_MS) }) } };
    const statuses = STATUSES[q.type ?? 'all'];
    const wantRefunds = !q.type || q.type === 'refund';
    const payments = { AND: [search.payment, between || {}] } satisfies Prisma.PaymentWhereInput;
    const refunds = { AND: [search.refund, between || {}] } satisfies Prisma.RefundWhereInput;
    return { statuses, wantRefunds, payments, refunds };
  }

  /** One page of payments and refunds together, newest first (keyset on created_at, id). */
  private async page({ statuses, wantRefunds, payments, refunds }: NonNullable<Awaited<ReturnType<TransactionsService['where']>>>, cursor: string | undefined, limit: number) {
    const db = this.prisma.db;
    const after = cursor ? decodeCursor(cursor) : null;
    const page = { orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }], take: limit + 1 };
    const order = { select: { id: true, caseNumber: true } };

    const [pays, refs] = await Promise.all([
      statuses.length
        ? db.payment.findMany({
            where: { AND: [payments, { status: { in: statuses } }, after ? afterCursor(after, 'desc') : {}] },
            ...page,
            select: { id: true, kind: true, status: true, amountPaise: true, method: true, razorpayOrderId: true, razorpayPaymentId: true, failureCode: true, appliedToOrder: true, createdAt: true, order, invoice: { select: { invoiceNo: true, taxablePaise: true, cgstPaise: true, sgstPaise: true, igstPaise: true } } },
          })
        : [],
      wantRefunds
        ? db.refund.findMany({
            where: { AND: [refunds, after ? afterCursor(after, 'desc') : {}] },
            ...page,
            select: { id: true, status: true, amountPaise: true, razorpayRefundId: true, createdAt: true, payment: { select: { method: true, order } } },
          })
        : [],
    ]);

    const rows = [
      ...pays.map((p) => ({
        id: p.id,
        type: 'PAYMENT' as const,
        kind: p.kind as string,
        status: p.status as string,
        amountPaise: p.amountPaise,
        method: p.method,
        reference: p.razorpayPaymentId ?? p.razorpayOrderId,
        invoice: p.invoice,
        failureCode: p.failureCode,
        /** paid twice, or after the order closed: this money has to go back */
        refundDue: p.status === 'CAPTURED' && !p.appliedToOrder,
        order: p.order,
        createdAt: p.createdAt,
      })),
      ...refs.map((r) => ({
        id: r.id,
        type: 'REFUND' as const,
        kind: 'REFUND',
        status: r.status as string,
        amountPaise: r.amountPaise,
        method: r.payment.method,
        reference: r.razorpayRefundId,
        invoice: null,
        failureCode: null,
        refundDue: false,
        order: r.payment.order,
        createdAt: r.createdAt,
      })),
    ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));

    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return { rows: items, nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null };
  }

  /** null = the text can match nothing. IDs by their unique index; the rest as in the orders list. */
  private async search(text: string | undefined): Promise<{ payment: Prisma.PaymentWhereInput; refund: Prisma.RefundWhereInput } | null> {
    if (!text) return { payment: {}, refund: {} };
    let payment: Prisma.PaymentWhereInput | null = null;
    if (/^pay_\w+$/.test(text)) payment = { razorpayPaymentId: text };
    else if (/^order_\w+$/.test(text)) payment = { razorpayOrderId: text };
    else if (/^rfnd_\w+$/.test(text)) return { payment: { refunds: { some: { razorpayRefundId: text } } }, refund: { razorpayRefundId: text } };
    else if (/^[A-Za-z]+\/\d\d-\d\d\/\d+$/.test(text)) payment = { invoice: { invoiceNo: text.toUpperCase() } };
    if (!payment) {
      const order = await this.orders.searchFilter(text);
      if (!order) return null;
      payment = { order };
    }
    return { payment, refund: { payment } };
  }
}
