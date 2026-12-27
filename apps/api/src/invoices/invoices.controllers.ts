import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { GSTR1_SECTION_NAMES, gstr1QuerySchema, uuidSchema, type Gstr1Query } from '@naamsaathi/shared';
import { z } from 'zod';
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

  /** GSTR-1 figures for a month or a quarter (on screen). */
  @Get('reports/gstr1')
  async gstr1(@CurrentUser() user: AuthUser, @Query({ schema: gstr1QuerySchema }) q: Gstr1Query) {
    const { report, ...rest } = await this.invoices.gstr1(user, q);
    return { ...rest, ...report };
  }

  /** One section as the GST Offline Tool's CSV: b2cs, b2cl, cdnur, hsn or docs. */
  @Get('reports/gstr1/:section')
  async gstr1Csv(
    @CurrentUser() user: AuthUser,
    @Param('section', { schema: z.enum(GSTR1_SECTION_NAMES) }) section: (typeof GSTR1_SECTION_NAMES)[number],
    @Query({ schema: gstr1QuerySchema }) q: Gstr1Query,
    @Res() reply: FastifyReply,
  ) {
    const { csv } = await this.invoices.gstr1(user, q, section);
    const name = `GSTR1-${q.from}${q.to === q.from ? '' : `-to-${q.to}`}-${section}.csv`;
    void reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${name}"`)
      .header('cache-control', 'private, no-store')
      .send(csv);
  }
}
