import { BadRequestException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ENV, type Env } from '../config/env.js';
import { toBytes } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { PaymentsService } from './payments.service.js';
import { webhookSignatureValid } from './razorpay.client.js';

/** Only the fields we use; Razorpay adds fields over time, so unknown ones are ignored (not refused). */
const webhookSchema = z.object({
  event: z.string().max(100),
  payload: z.object({
    payment: z
      .object({
        entity: z.object({
          id: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/),
          order_id: z.string().nullable().optional(),
          amount: z.number().int(),
          currency: z.string(),
          status: z.string(),
          method: z.string().nullable().optional(),
          error_code: z.string().nullable().optional(),
        }),
      })
      .optional(),
    refund: z
      .object({
        entity: z.object({ id: z.string().regex(/^rfnd_[A-Za-z0-9]{6,40}$/), payment_id: z.string(), amount: z.number().int(), status: z.string(), notes: z.unknown().optional() }),
      })
      .optional(),
  }),
});

/**
 * Razorpay webhooks: signature checked on the raw bytes, each event stored once (provider +
 * event id), handled idempotently. A failure answers 500 so Razorpay retries later.
 */
@Injectable()
export class WebhooksService {
  private readonly log = new Logger(WebhooksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async razorpay(raw: Buffer | undefined, signature: string | undefined, eventIdHeader: string | undefined) {
    const secret = this.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) throw new ServiceUnavailableException({ code: 'PAYMENTS_UNAVAILABLE', message: 'Not configured.' });
    if (!raw || !signature || !webhookSignatureValid(raw, signature, secret)) {
      this.log.warn('Razorpay webhook with a bad signature refused');
      throw new BadRequestException({ code: 'INVALID_SIGNATURE', message: 'Invalid signature.' });
    }

    let body: z.infer<typeof webhookSchema>;
    try {
      body = webhookSchema.parse(JSON.parse(raw.toString('utf8')));
    } catch {
      throw new BadRequestException({ code: 'INVALID_PAYLOAD', message: 'Invalid payload.' });
    }

    const payloadHash = createHash('sha256').update(raw).digest();
    const eventId = eventIdHeader && /^[A-Za-z0-9_-]{1,100}$/.test(eventIdHeader) ? eventIdHeader : payloadHash.toString('hex');
    const db = this.prisma.db;

    // INSERT ... ON CONFLICT DO NOTHING: a re-delivery is recognised without raising an error.
    const inserted = await db.webhookEvent.createMany({
      data: [{ provider: 'razorpay', eventId, eventType: body.event, payloadHash: toBytes(payloadHash) }],
      skipDuplicates: true,
    });
    const row = await db.webhookEvent.findUniqueOrThrow({
      where: { provider_eventId: { provider: 'razorpay', eventId } },
      select: { id: true, processedAt: true },
    });
    if (inserted.count === 0 && row.processedAt) return { status: 'duplicate' };
    // the event id header is not signed: the same signed body under a new id is a re-delivery too
    const sameBody = await db.webhookEvent.findFirst({ where: { provider: 'razorpay', payloadHash: toBytes(payloadHash), processedAt: { not: null }, id: { not: row.id } }, select: { id: true } });
    if (sameBody) {
      await db.webhookEvent.update({ where: { id: row.id }, data: { processedAt: new Date(), error: 'duplicate body' }, select: { id: true } });
      return { status: 'duplicate' };
    }
    // (not processed yet = an earlier delivery failed half-way: handle it again; handlers are idempotent)
    const rowId = row.id;

    try {
      await this.dispatch(body);
      await db.webhookEvent.update({ where: { id: rowId }, data: { processedAt: new Date(), error: null }, select: { id: true } });
      return { status: 'ok' };
    } catch (e) {
      const name = e instanceof Error ? e.name : 'UnknownError';
      await db.webhookEvent.update({ where: { id: rowId }, data: { error: name.slice(0, 100) }, select: { id: true } }).catch(() => undefined);
      throw e;
    }
  }

  private async dispatch(body: z.infer<typeof webhookSchema>): Promise<void> {
    const pay = body.payload.payment?.entity;
    const refund = body.payload.refund?.entity;
    switch (body.event) {
      case 'payment.captured':
      case 'order.paid':
        if (pay?.order_id && pay.status === 'captured' && pay.currency === 'INR') {
          await this.payments.applyCapture({ razorpayOrderId: pay.order_id, razorpayPaymentId: pay.id, amountPaise: pay.amount, method: pay.method ?? null, signatureVerified: false });
        }
        return;
      case 'payment.failed':
        if (pay?.order_id) await this.payments.markFailed(pay.order_id, pay.error_code);
        return;
      case 'refund.processed':
        if (refund) await this.payments.refundProcessed(refund);
        return;
      case 'refund.failed':
        if (refund) await this.payments.failRefund(refund.id, refund.notes);
        return;
      default:
        return; // events we do not subscribe to are acknowledged and ignored
    }
  }
}
