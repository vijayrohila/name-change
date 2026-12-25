import { Controller, Get, Param, Res } from '@nestjs/common';
import { uuidSchema } from '@naamsaathi/shared';
import type { FastifyReply } from 'fastify';
import { CurrentUser, Roles, type AuthUser } from '../auth/decorators.js';
import { InvoicesService } from './invoices.service.js';

const id = { schema: uuidSchema };

async function sendPdf(reply: FastifyReply, file: { fileName: string; pdf: Buffer }) {
  void reply
    .header('content-type', 'application/pdf')
    .header('content-disposition', `attachment; filename="${file.fileName}"`)
    .header('cache-control', 'private, no-store')
    .send(file.pdf);
}

@Roles('CUSTOMER')
@Controller('customer')
export class CustomerInvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get('orders/:orderId/invoices')
  list(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string) {
    return this.invoices.listForOrder(user, orderId);
  }

  @Get('invoices/:invoiceId/pdf')
  async pdf(@CurrentUser() user: AuthUser, @Param('invoiceId', id) invoiceId: string, @Res() reply: FastifyReply) {
    await sendPdf(reply, await this.invoices.pdf(user, invoiceId));
  }

  @Get('orders/:orderId/credit-notes')
  creditNotes(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string) {
    return this.invoices.listCreditNotes(user, orderId);
  }

  @Get('credit-notes/:creditNoteId/pdf')
  async creditNotePdf(@CurrentUser() user: AuthUser, @Param('creditNoteId', id) creditNoteId: string, @Res() reply: FastifyReply) {
    await sendPdf(reply, await this.invoices.creditNotePdf(user, creditNoteId));
  }
}

@Roles('ADMIN')
@Controller('admin')
export class AdminInvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get('orders/:orderId/invoices')
  list(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string) {
    return this.invoices.listForOrder(user, orderId);
  }

  @Get('invoices/:invoiceId/pdf')
  async pdf(@CurrentUser() user: AuthUser, @Param('invoiceId', id) invoiceId: string, @Res() reply: FastifyReply) {
    await sendPdf(reply, await this.invoices.pdf(user, invoiceId));
  }

  @Get('orders/:orderId/credit-notes')
  creditNotes(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string) {
    return this.invoices.listCreditNotes(user, orderId);
  }

  @Get('credit-notes/:creditNoteId/pdf')
  async creditNotePdf(@CurrentUser() user: AuthUser, @Param('creditNoteId', id) creditNoteId: string, @Res() reply: FastifyReply) {
    await sendPdf(reply, await this.invoices.creditNotePdf(user, creditNoteId));
  }
}
