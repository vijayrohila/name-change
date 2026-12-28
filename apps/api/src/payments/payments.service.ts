import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, type PaymentKind, type PaymentStatus } from '@naamsaathi/db';
import {
  amountFor,
  formatCaseNo,
  paymentOptions,
  type CreatePayment,
  type OrderStateName,
  type RefundRequest,
  type VerifyPayment,
} from '@naamsaathi/shared';
import { randomBytes } from 'node:crypto';
import { CatalogueService } from '../catalogue/catalogue.service.js';
import { ENV, type Env } from '../config/env.js';
import { AAD, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { InvoicesService } from '../invoices/invoices.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { lockOrder, startAfterPayment, type Tx } from '../orders/progress.js';
import { checkoutSignatureValid, RazorpayClient, RazorpayError, type RzpPayment } from './razorpay.client.js';

/** Payment statuses that already hold the money. */
const MONEY_IN: PaymentStatus[] = ['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'];
const CLOSED_STATES = ['COMPLETED', 'CANCELLED', 'REFUNDED'];

export type CaptureResult = 'captured' | 'already' | 'excess' | 'mismatch' | 'unknown';

const bad = (code: string, message: string) => new BadRequestException({ code, message });

/**
 * Razorpay payments. Amounts are decided here from the order (never by the browser). The
 * browser's "success" is only trusted after its signature is checked AND Razorpay confirms the
 * payment; webhooks deliver the same facts independently, and every step is idempotent.
 */
@Injectable()
export class PaymentsService {
  private readonly log = new Logger(PaymentsService.name);
  private readonly rzp: RazorpayClient | null;
  private readonly keySecret: string | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly catalogue: CatalogueService,
    private readonly notifications: NotificationService,
    private readonly invoices: InvoicesService,
    @Inject(ENV) env: Env,
  ) {
    const ready = env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET;
    this.rzp = ready ? new RazorpayClient({ keyId: env.RAZORPAY_KEY_ID!, keySecret: env.RAZORPAY_KEY_SECRET!, baseUrl: env.RAZORPAY_BASE_URL }) : null;
    this.keySecret = env.RAZORPAY_KEY_SECRET ?? null;
  }

  /** The Razorpay client, or null when the keys are not set (used by the daily check). */
  get razorpay(): RazorpayClient | null {
    return this.rzp;
  }

  private client(): RazorpayClient {
    if (!this.rzp) throw new ServiceUnavailableException({ code: 'PAYMENTS_UNAVAILABLE', message: 'Online payment is not available right now.' });
    return this.rzp;
  }

  // ───────────── customer: start a checkout ─────────────

  async createCheckout(customerId: string, orderId: string, body: CreatePayment) {
    const rzp = this.client();
    const db = this.prisma.db;

    // The same attempt sent twice (double click, retry) gets the same checkout back.
    const existing = await this.byIdempotencyKey(body.idempotencyKey);
    if (existing) return this.reuse(existing, customerId, orderId);

    const order = await db.order.findFirst({
      where: { id: orderId, customerId },
      select: {
        state: true,
        totalPaise: true,
        paidPaise: true,
        caseNumber: true,
        plan: { select: { allowsPartialPayment: true } },
        service: { select: { allowsPartialPayment: true } },
      },
    });
    if (!order) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    const options = paymentOptions({
      state: order.state as OrderStateName,
      totalPaise: order.totalPaise,
      paidPaise: order.paidPaise,
      allowsPartialPayment: order.plan?.allowsPartialPayment ?? order.service.allowsPartialPayment,
    });
    const amountPaise = amountFor(body.kind, options);
    if (amountPaise === null) throw new ConflictException({ code: 'PAYMENT_NOT_AVAILABLE', message: 'This payment is not possible for this order now.', options });

    const caseNo = formatCaseNo(order.caseNumber);
    let rzpOrder;
    try {
      rzpOrder = await rzp.createOrder(amountPaise, `${caseNo}-${randomBytes(4).toString('hex')}`, { orderId, kind: body.kind });
    } catch (e) {
      this.log.error(`Razorpay order for ${caseNo} failed: ${e instanceof Error ? e.message : 'unknown'}`);
      throw new HttpException({ code: 'PAYMENT_PROVIDER_ERROR', message: 'Could not start the payment. Please try again.' }, HttpStatus.BAD_GATEWAY);
    }
    if (rzpOrder.amount !== amountPaise || rzpOrder.currency !== 'INR') {
      throw new HttpException({ code: 'PAYMENT_PROVIDER_ERROR', message: 'Could not start the payment. Please try again.' }, HttpStatus.BAD_GATEWAY);
    }

    try {
      await db.payment.create({
        data: { orderId, kind: body.kind as PaymentKind, amountPaise, razorpayOrderId: rzpOrder.id, idempotencyKey: body.idempotencyKey },
        select: { id: true },
      });
    } catch (e) {
      // The same key raced in from a second request: answer with the one that won.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const winner = await this.byIdempotencyKey(body.idempotencyKey);
        if (winner) return this.reuse(winner, customerId, orderId);
      }
      throw e;
    }
    return this.checkoutPayload(rzpOrder.id, amountPaise, body.kind, caseNo, orderId);
  }

  private byIdempotencyKey(key: string) {
    return this.prisma.db.payment.findUnique({
      where: { idempotencyKey: key },
      select: { orderId: true, kind: true, status: true, amountPaise: true, razorpayOrderId: true, order: { select: { customerId: true, caseNumber: true } } },
    });
  }

  private reuse(
    p: NonNullable<Awaited<ReturnType<PaymentsService['byIdempotencyKey']>>>,
    customerId: string,
    orderId: string,
  ) {
    if (p.orderId !== orderId || p.order.customerId !== customerId) {
      throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED', message: 'Start a new payment.' });
    }
    if (p.status !== 'CREATED' && p.status !== 'FAILED') {
      throw new ConflictException({ code: 'PAYMENT_ALREADY_DONE', message: 'This payment is already complete.' });
    }
    return this.checkoutPayload(p.razorpayOrderId, p.amountPaise, p.kind, formatCaseNo(p.order.caseNumber), orderId);
  }

  /** Everything Razorpay Checkout needs in the browser. No personal data: Checkout asks for it. */
  private checkoutPayload(razorpayOrderId: string, amountPaise: number, kind: string, caseNo: string, orderId: string) {
    return {
      keyId: this.client().keyId,
      razorpayOrderId,
      amountPaise,
      currency: 'INR',
      name: 'NaamSaathi',
      description: `${caseNo} ${kind === 'FULL' ? 'payment' : kind.toLowerCase() + ' payment'}`,
      notes: { orderId },
    };
  }

  // ───────────── customer: Checkout says "paid" ─────────────

  async verifyCheckout(customerId: string, orderId: string, body: VerifyPayment) {
    const rzp = this.client();
    const payment = await this.prisma.db.payment.findFirst({
      where: { razorpayOrderId: body.razorpayOrderId, orderId, order: { customerId } },
      select: { amountPaise: true },
    });
    if (!payment) throw new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Payment not found.' });

    if (!checkoutSignatureValid(body.razorpayOrderId, body.razorpayPaymentId, body.razorpaySignature, this.keySecret!)) {
      this.log.warn(`Bad checkout signature for order ${orderId}`);
      throw bad('INVALID_SIGNATURE', 'The payment could not be verified.');
    }

    // Ask Razorpay itself: right order, right amount, money really taken.
    let p: RzpPayment;
    try {
      p = await rzp.fetchPayment(body.razorpayPaymentId);
      if (p.order_id !== body.razorpayOrderId || p.amount !== payment.amountPaise || p.currency !== 'INR') {
        throw bad('PAYMENT_MISMATCH', 'The payment does not match this order.');
      }
      if (p.status === 'authorized') p = await rzp.capture(p.id, p.amount);
    } catch (e) {
      if (e instanceof HttpException) throw e;
      this.log.error(`Razorpay check for order ${orderId} failed: ${e instanceof Error ? e.message : 'unknown'}`);
      // The webhook will still record the payment; tell the customer it is being confirmed.
      throw new HttpException({ code: 'PAYMENT_CONFIRMING', message: 'We are confirming your payment. This page will update shortly.' }, HttpStatus.ACCEPTED);
    }
    if (p.status !== 'captured') {
      throw new ConflictException({ code: 'PAYMENT_NOT_CAPTURED', message: 'The payment was not completed.' });
    }

    const result = await this.applyCapture({ razorpayOrderId: p.order_id!, razorpayPaymentId: p.id, amountPaise: p.amount, method: p.method, signatureVerified: true });
    const order = await this.prisma.db.order.findUniqueOrThrow({ where: { id: orderId }, select: { state: true, stageKey: true, paidPaise: true, totalPaise: true } });
    return { result, order };
  }

  // ───────────── recording money (checkout verify + webhooks) ─────────────

  /**
   * Records a captured payment exactly once, however many times and in whatever order the
   * browser and the webhooks report it. The order row is locked, so two reports never both count.
   */
  async applyCapture(args: { razorpayOrderId: string; razorpayPaymentId: string; amountPaise: number; method: string | null; signatureVerified: boolean }): Promise<CaptureResult> {
    const db = this.prisma.db;
    const found = await db.payment.findUnique({ where: { razorpayOrderId: args.razorpayOrderId }, select: { id: true, orderId: true } });
    if (!found) {
      this.log.warn('Capture for a Razorpay order we did not create; ignored');
      return 'unknown';
    }
    const order0 = await db.order.findUniqueOrThrow({ where: { id: found.orderId }, select: { serviceId: true } });
    const service = await this.catalogue.get(order0.serviceId, { includeInactive: true });

    const result = await db.$transaction(async (tx): Promise<Exclude<CaptureResult, 'captured'> | { invoiceId: string | null }> => {
      await lockOrder(tx, found.orderId);
      const p = await tx.payment.findUniqueOrThrow({ where: { id: found.id }, select: { status: true, amountPaise: true, kind: true, signatureVerifiedAt: true, razorpayPaymentId: true } });
      const now = new Date();

      if (MONEY_IN.includes(p.status)) {
        if (p.razorpayPaymentId && p.razorpayPaymentId !== args.razorpayPaymentId) {
          // a second payment on the same Razorpay order: the money is real, so flag it for refund once
          const seen = await tx.auditLog.count({ where: { action: 'PAYMENT_SECOND_CAPTURE', entityId: found.id, metadata: { path: ['razorpayPaymentId'], equals: args.razorpayPaymentId } } });
          if (!seen) {
            await tx.orderEvent.create({ data: { orderId: found.orderId, type: 'PAYMENT_NEEDS_REFUND', isPublic: false, params: { paymentId: found.id, razorpayPaymentId: args.razorpayPaymentId, amountPaise: args.amountPaise } }, select: { id: true } });
            await this.audit(tx, null, 'PAYMENT_SECOND_CAPTURE', found.id, { orderId: found.orderId, razorpayPaymentId: args.razorpayPaymentId, amountPaise: args.amountPaise });
          }
          return 'already';
        }
        if (args.signatureVerified && !p.signatureVerifiedAt) {
          await tx.payment.update({ where: { id: found.id }, data: { signatureVerifiedAt: now }, select: { id: true } });
        }
        return 'already';
      }
      if (args.amountPaise !== p.amountPaise) {
        await tx.payment.update({ where: { id: found.id }, data: { status: 'FAILED', failureCode: 'AMOUNT_MISMATCH' }, select: { id: true } });
        await this.audit(tx, null, 'PAYMENT_AMOUNT_MISMATCH', found.id, { orderId: found.orderId });
        this.log.error(`Amount mismatch on payment ${found.id}`);
        return 'mismatch';
      }

      const order = await tx.order.findUniqueOrThrow({ where: { id: found.orderId }, select: { state: true, paidPaise: true, totalPaise: true } });
      const excess = CLOSED_STATES.includes(order.state) || order.paidPaise + p.amountPaise > order.totalPaise;
      await tx.payment.update({
        where: { id: found.id },
        data: {
          status: 'CAPTURED',
          razorpayPaymentId: args.razorpayPaymentId,
          method: args.method?.slice(0, 30) ?? null,
          failureCode: null,
          appliedToOrder: !excess,
          ...(args.signatureVerified && { signatureVerifiedAt: now }),
        },
        select: { id: true },
      });

      if (excess) {
        // Paid twice, or after the order closed: keep the money out of the order and flag it for refund.
        await tx.orderEvent.create({ data: { orderId: found.orderId, type: 'PAYMENT_NEEDS_REFUND', isPublic: false, params: { paymentId: found.id, amountPaise: p.amountPaise } }, select: { id: true } });
        await this.audit(tx, null, 'PAYMENT_EXCESS', found.id, { orderId: found.orderId, amountPaise: p.amountPaise });
        return 'excess';
      }

      await tx.order.update({
        where: { id: found.orderId },
        data: { paidPaise: { increment: p.amountPaise }, lastActivityAt: now, version: { increment: 1 } },
        select: { id: true },
      });
      // GST invoice in the same transaction: numbers stay consecutive, a rollback burns none
      const invoice = await this.invoices.issueInTx(tx, {
        paymentId: found.id,
        orderId: found.orderId,
        amountPaise: p.amountPaise,
        kind: p.kind,
        razorpayPaymentId: args.razorpayPaymentId,
        method: args.method,
        service,
      });
      await tx.orderEvent.create({
        data: { orderId: found.orderId, type: 'PAYMENT_CAPTURED', params: { kind: p.kind, amountPaise: p.amountPaise, ...(invoice && { invoiceNo: invoice.invoiceNo }) } },
        select: { id: true },
      });
      if (order.state === 'PAYMENT_PENDING') {
        if (service) await startAfterPayment(tx, service, found.orderId);
        else await tx.order.update({ where: { id: found.orderId }, data: { state: 'IN_PROGRESS' }, select: { id: true } });
      }
      return { invoiceId: invoice?.id ?? null };
    });
    if (typeof result === 'object') {
      // the payment message carries the GST invoice as a PDF (email only)
      await this.notifications.orderUpdate(found.orderId, 'PAYMENT_RECEIVED', result.invoiceId ? { kind: 'INVOICE', id: result.invoiceId } : undefined);
      return 'captured';
    }
    return result;
  }

  async markFailed(razorpayOrderId: string, errorCode: string | null | undefined): Promise<void> {
    const code = errorCode && /^[A-Z_]{1,60}$/.test(errorCode) ? errorCode : 'UNKNOWN';
    // A failed try can be followed by a successful one on the same Razorpay order: only CREATED/FAILED change.
    await this.prisma.db.payment.updateMany({
      where: { razorpayOrderId, status: { in: ['CREATED', 'FAILED'] } },
      data: { status: 'FAILED', failureCode: code },
    });
  }

  // ───────────── admin: refunds ─────────────

  async refund(admin: { id: string }, paymentId: string, body: RefundRequest) {
    const rzp = this.client();
    const db = this.prisma.db;
    const found = await db.payment.findUnique({ where: { id: paymentId }, select: { orderId: true } });
    if (!found) throw new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Payment not found.' });

    // 1. Reserve the amount and write the refund row first, so a crash never refunds twice.
    const reserved = await db.$transaction(async (tx) => {
      await lockOrder(tx, found.orderId);
      const p = await tx.payment.findUniqueOrThrow({
        where: { id: paymentId },
        select: { status: true, amountPaise: true, refundedPaise: true, razorpayPaymentId: true, appliedToOrder: true },
      });
      if ((p.status !== 'CAPTURED' && p.status !== 'PARTIALLY_REFUNDED') || !p.razorpayPaymentId) {
        throw new ConflictException({ code: 'NOT_REFUNDABLE', message: 'Only a captured payment can be refunded.' });
      }
      const left = p.amountPaise - p.refundedPaise;
      if (body.amountPaise > left) throw bad('REFUND_TOO_LARGE', `At most ${left} paise can be refunded.`);

      const refund = await tx.refund.create({
        data: { paymentId, amountPaise: body.amountPaise, reasonEnc: this.crypto.encryptString(body.reason, AAD.refundReason), createdById: admin.id },
        select: { id: true },
      });
      await this.shiftRefunded(tx, paymentId, found.orderId, body.amountPaise, p.appliedToOrder);
      await tx.orderEvent.create({
        data: { orderId: found.orderId, type: 'REFUND_STARTED', actorId: admin.id, actorRole: 'ADMIN', params: { amountPaise: body.amountPaise } },
        select: { id: true },
      });
      await this.audit(tx, admin.id, 'REFUND_CREATED', refund.id, { paymentId, orderId: found.orderId, amountPaise: body.amountPaise });
      return { refundId: refund.id, razorpayPaymentId: p.razorpayPaymentId, applied: p.appliedToOrder };
    });

    // 2. Ask Razorpay. A clear "no" undoes the reservation; no answer leaves it PENDING for the webhook.
    try {
      const r = await rzp.refund(reserved.razorpayPaymentId, body.amountPaise, { refundId: reserved.refundId });
      await db.refund.update({
        where: { id: reserved.refundId },
        data: { razorpayRefundId: r.id, status: r.status === 'processed' ? 'PROCESSED' : 'PENDING' },
        select: { id: true },
      });
      if (r.status === 'processed') await this.creditNoteFor(reserved.refundId);
      return { refundId: reserved.refundId, status: r.status === 'processed' ? 'PROCESSED' : 'PENDING' };
    } catch (e) {
      if (e instanceof RazorpayError && e.status >= 400 && e.status < 500) {
        await this.failRefund(reserved.refundId);
        throw new HttpException({ code: 'REFUND_REFUSED', message: 'Razorpay refused the refund.', providerCode: e.code }, HttpStatus.BAD_GATEWAY);
      }
      this.log.error(`Refund ${reserved.refundId}: no clear answer from Razorpay; waiting for the webhook`);
      return { refundId: reserved.refundId, status: 'PENDING' };
    }
  }

  /** refund.processed webhook. */
  async refundProcessed(r: { id: string; notes?: unknown }): Promise<void> {
    const refundId = this.refundIdFromNotes(r.notes);
    const where = { OR: [{ razorpayRefundId: r.id }, ...(refundId ? [{ id: refundId }] : [])], status: { not: 'FAILED' as const } };
    await this.prisma.db.refund.updateMany({ where, data: { status: 'PROCESSED', razorpayRefundId: r.id } });
    for (const x of await this.prisma.db.refund.findMany({ where: { razorpayRefundId: r.id, status: 'PROCESSED' }, select: { id: true } })) {
      await this.creditNoteFor(x.id);
    }
  }

  /**
   * GST credit note once a refund is processed. Runs under the order's row lock, so the direct
   * Razorpay answer and the webhook never both issue one; a problem is logged, never undoes the refund.
   */
  private async creditNoteFor(refundId: string): Promise<void> {
    try {
      const note = await this.prisma.db.$transaction(async (tx) => {
        const r = await tx.refund.findUniqueOrThrow({ where: { id: refundId }, select: { payment: { select: { orderId: true } } } });
        await lockOrder(tx, r.payment.orderId);
        return this.invoices.issueCreditNoteInTx(tx, refundId);
      });
      // only the call that issued it tells the customer, with the credit note attached
      if (note?.created) await this.notifications.orderUpdate(note.orderId, 'REFUND_PROCESSED', { kind: 'CREDIT_NOTE', id: note.id });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return; // issued by the other path
      this.log.error(`Credit note for refund ${refundId} not issued: ${e instanceof Error ? e.name : 'error'}`);
    }
  }

  /** refund.failed webhook, or Razorpay refusing at once: the reserved amount goes back. */
  async failRefund(refundIdOrRazorpayId: string, notes?: unknown): Promise<void> {
    const db = this.prisma.db;
    const viaNotes = this.refundIdFromNotes(notes);
    const refund = await db.refund.findFirst({
      where: refundIdOrRazorpayId.startsWith('rfnd_')
        ? { OR: [{ razorpayRefundId: refundIdOrRazorpayId }, ...(viaNotes ? [{ id: viaNotes }] : [])] }
        : { id: refundIdOrRazorpayId },
      select: { id: true, paymentId: true, amountPaise: true, payment: { select: { orderId: true, appliedToOrder: true } } },
    });
    if (!refund) return;
    await db.$transaction(async (tx) => {
      await lockOrder(tx, refund.payment.orderId);
      // only a refund still waiting can fail: a processed one (with its credit note) is never undone
      const changed = await tx.refund.updateMany({ where: { id: refund.id, status: 'PENDING' }, data: { status: 'FAILED' } });
      if (changed.count === 0) return; // already undone
      await this.shiftRefunded(tx, refund.paymentId, refund.payment.orderId, -refund.amountPaise, refund.payment.appliedToOrder);
      await this.audit(tx, null, 'REFUND_FAILED', refund.id, { paymentId: refund.paymentId });
    });
  }

  /** Moves `amount` between "paid" and "refunded" (negative = undo). Keeps both statuses right. */
  private async shiftRefunded(tx: Tx, paymentId: string, orderId: string, amount: number, appliedToOrder: boolean) {
    const p = await tx.payment.update({
      where: { id: paymentId },
      data: { refundedPaise: { increment: amount } },
      select: { refundedPaise: true, amountPaise: true },
    });
    const status: PaymentStatus = p.refundedPaise === 0 ? 'CAPTURED' : p.refundedPaise >= p.amountPaise ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    await tx.payment.update({ where: { id: paymentId }, data: { status }, select: { id: true } });
    if (appliedToOrder) {
      await tx.order.update({
        where: { id: orderId },
        data: { paidPaise: { decrement: amount }, lastActivityAt: new Date(), version: { increment: 1 } },
        select: { id: true },
      });
    }
  }

  private refundIdFromNotes(notes: unknown): string | null {
    const id = (notes as { refundId?: unknown } | null | undefined)?.refundId;
    return typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id) ? id : null;
  }

  private async audit(tx: Tx, actorId: string | null, action: string, entityId: string, metadata: Prisma.InputJsonObject) {
    await tx.auditLog.create({
      data: { actorId, actorRole: actorId ? 'ADMIN' : null, action, entity: action.startsWith('REFUND') ? 'refund' : 'payment', entityId, metadata },
      select: { id: true },
    });
  }
}
