import { Module } from '@nestjs/common';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { AdminPaymentsController, CustomerPaymentsController, WebhooksController } from './payments.controllers.js';
import { PaymentsService } from './payments.service.js';
import { WebhooksService } from './webhooks.service.js';

/** Razorpay: checkout, verification, webhooks, refunds. */
@Module({
  imports: [OrdersModule, InvoicesModule],
  controllers: [CustomerPaymentsController, AdminPaymentsController, WebhooksController],
  providers: [PaymentsService, WebhooksService],
})
export class PaymentsModule {}
