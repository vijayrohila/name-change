import { Body, Controller, Headers, HttpCode, Param, Post, Req, type RawBodyRequest } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import {
  createPaymentSchema,
  refundSchema,
  uuidSchema,
  verifyPaymentSchema,
  type CreatePayment,
  type RefundRequest,
  type VerifyPayment,
} from '@naamsaathi/shared';
import type { FastifyRequest } from 'fastify';
import { CurrentUser, Public, Roles, type AuthUser } from '../auth/decorators.js';
import { PaymentsService } from './payments.service.js';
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
