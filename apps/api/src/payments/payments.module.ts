import { Module } from '@nestjs/common';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { AdminPaymentsController, AdminReconciliationController, AdminTransactionsController, CustomerPaymentsController, WebhooksController } from './payments.controllers.js';
import { PaymentsService } from './payments.service.js';
import { ReconciliationService } from './reconciliation.service.js';
import { TransactionsService } from './transactions.service.js';
import { WebhooksService } from './webhooks.service.js';

/** Razorpay: checkout, verification, webhooks, refunds, the daily check against Razorpay. */
@Module({
  imports: [OrdersModule, InvoicesModule],
  controllers: [CustomerPaymentsController, AdminPaymentsController, AdminReconciliationController, AdminTransactionsController, WebhooksController],
  providers: [PaymentsService, WebhooksService, ReconciliationService, TransactionsService],
})
export class PaymentsModule {}
