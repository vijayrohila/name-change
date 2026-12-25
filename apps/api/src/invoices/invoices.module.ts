import { Module } from '@nestjs/common';
import { AdminInvoicesController, CustomerInvoicesController } from './invoices.controllers.js';
import { InvoicesService } from './invoices.service.js';

/** GST tax invoices: issued with each captured payment, downloadable as PDF. */
@Module({
  controllers: [CustomerInvoicesController, AdminInvoicesController],
  providers: [InvoicesService],
  exports: [InvoicesService],
})
export class InvoicesModule {}
