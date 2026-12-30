import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, Res, type RawBodyRequest } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import {
  reconcileListQuerySchema,
  reconcileRunSchema,
  type ReconcileListQuery,
  type ReconcileRun,
  createPaymentSchema,
  refundSchema,
  transactionExportSchema,
  transactionQuerySchema,
  uuidSchema,
  verifyPaymentSchema,
  type CreatePayment,
  type RefundRequest,
  type TransactionFilters,
  type TransactionQuery,
  type VerifyPayment,
} from '@naamsaathi/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CurrentUser, Public, Roles, type AuthUser } from '../auth/decorators.js';
import { PaymentsService } from './payments.service.js';
import { ReconciliationService } from './reconciliation.service.js';
import { TransactionsService } from './transactions.service.js';
import { WebhooksService } from './webhooks.service.js';

const TEN_MINUTES = 10 * 60_000;
const id = { schema: uuidSchema };

@Roles('CUSTOMER')
@Controller('customer/orders/:orderId/payments')
export class CustomerPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /** Starts a Razorpay Checkout for FULL, ADVANCE or BALANCE; the amount is decided here. */
  @Throttle({ default: { limit: 20, ttl: TEN_MINUTES } })
  @Post()
  @HttpCode(200)
  create(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string, @Body({ schema: createPaymentSchema }) body: CreatePayment) {
    return this.payments.createCheckout(user.id, orderId, body);
  }

  /** Checkout's success handler posts here. */
  @Throttle({ default: { limit: 20, ttl: TEN_MINUTES } })
  @Post('verify')
  @HttpCode(200)
  verify(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string, @Body({ schema: verifyPaymentSchema }) body: VerifyPayment) {
    return this.payments.verifyCheckout(user.id, orderId, body);
  }
}

@Roles('ADMIN')
@Controller('admin/payments')
export class AdminPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post(':paymentId/refund')
  @HttpCode(200)
  refund(@CurrentUser() user: AuthUser, @Param('paymentId', id) paymentId: string, @Body({ schema: refundSchema }) body: RefundRequest) {
    return this.payments.refund(user, paymentId, body);
  }
}

/** Every payment and refund, for the admin's Transactions page. */
@Roles('ADMIN')
@Controller('admin/transactions')
export class AdminTransactionsController {
  constructor(private readonly transactions: TransactionsService) {}

  @Get()
  list(@Query({ schema: transactionQuerySchema }) q: TransactionQuery) {
    return this.transactions.list(q);
  }

  /** The same filters as a CSV file; the byte-order mark makes Excel read it as UTF-8. */
  @Throttle({ default: { limit: 20, ttl: TEN_MINUTES } })
  @Get('export')
  async export(@CurrentUser() user: AuthUser, @Query({ schema: transactionExportSchema }) q: TransactionFilters, @Res() reply: FastifyReply) {
    const body = await this.transactions.export(user, q);
    void reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="transactions.csv"').header('cache-control', 'private, no-store').send(`\uFEFF${body}`);
  }
}

/** The daily check against Razorpay: past runs, and a run on demand (audited). */
@Roles('ADMIN')
@Controller('admin/reconciliation')
export class AdminReconciliationController {
  constructor(private readonly recon: ReconciliationService) {}

  @Get()
  list(@Query({ schema: reconcileListQuerySchema }) q: ReconcileListQuery) {
    return this.recon.list(q.limit);
  }

  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @Post('run')
  @HttpCode(200)
  run(@CurrentUser() user: AuthUser, @Body({ schema: reconcileRunSchema }) body: ReconcileRun) {
    return this.recon.runForAdmin(user, body.day);
  }
}

/** Server-to-server: authenticated by the webhook signature, not by login. */
@Public()
@SkipThrottle()
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Post('razorpay')
  @HttpCode(200)
  razorpay(
    @Req() req: RawBodyRequest<FastifyRequest>,
    @Headers('x-razorpay-signature') signature: string | undefined,
    @Headers('x-razorpay-event-id') eventId: string | undefined,
  ) {
    return this.webhooks.razorpay(req.rawBody, signature, eventId);
  }
}
