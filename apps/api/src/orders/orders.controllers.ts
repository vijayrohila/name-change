import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { sendPdf } from './draft-pdf.js';
import { Throttle } from '@nestjs/throttler';
import {
  parseCaseNo,
  draftPdfQuerySchema,
  type DraftPdfQuery,
  advanceStageSchema,
  cancelOrderSchema,
  createDraftSchema,
  holdOrderSchema,
  requestDraftChangesSchema,
  type AdvanceStage,
  type CancelOrder,
  type CreateDraft,
  type HoldOrder,
  type RequestDraftChanges,
  adminOrderListQuerySchema,
  createOrderSchema,
  pageQuerySchema,
  rejectDocumentSchema,
  uploadCompleteSchema,
  uploadIntentSchema,
  uuidSchema,
  type AdminOrderListQuery,
  type CreateOrder,
  type PageQuery,
  type RejectDocument,
  type UploadComplete,
  type UploadIntent,
} from '@naamsaathi/shared';
import { CurrentUser, Roles, type AuthUser } from '../auth/decorators.js';
import type { RequestMeta } from '../auth/session.service.js';
import { ReqMeta } from '../core/request-meta.js';
import { DocumentsService } from './documents.service.js';
import { DraftsService } from './drafts.service.js';
import { OrderActionsService } from './order-actions.service.js';
import { OrdersService } from './orders.service.js';

const HOUR = 60 * 60_000;
const TEN_MINUTES = 10 * 60_000;
const id = { schema: uuidSchema };

/** Customer: place orders, see one order, upload and download its documents. Own orders only. */
@Roles('CUSTOMER')
@Controller('customer/orders')
export class CustomerOrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly documents: DocumentsService,
    private readonly drafts: DraftsService,
    private readonly actions: OrderActionsService,
  ) {}

  @Throttle({ default: { limit: 30, ttl: HOUR } })
  @Post()
  create(@CurrentUser() user: AuthUser, @Body({ schema: createOrderSchema }) body: CreateOrder, @ReqMeta() meta: RequestMeta) {
    return this.orders.create(user.id, body, meta);
  }

  /** "Track my case": the customer's own order with this case number (someone else's looks missing). */
  @Throttle({ default: { limit: 30, ttl: HOUR } })
  @Get('by-case/:caseNo')
  async byCase(@CurrentUser() user: AuthUser, @Param('caseNo', { schema: z.string().max(20) }) caseNo: string) {
    const n = parseCaseNo(caseNo);
    const o = n ? await this.orders.findByCaseNumber(user.id, n) : null;
    if (!o) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'No case with this number on your account.' });
    return o;
  }

  @Get(':orderId')
  detail(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string) {
    return this.orders.detailForCustomer(user.id, orderId);
  }

  /** Step 1: a pre-signed S3 form for one checklist item. */
  @Throttle({ default: { limit: 30, ttl: TEN_MINUTES } })
  @Post(':orderId/documents/upload-url')
  @HttpCode(200)
  uploadUrl(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string, @Body({ schema: uploadIntentSchema }) body: UploadIntent) {
    return this.documents.createUpload(user.id, orderId, body);
  }

  /** Step 2: after the browser's upload to S3 succeeded. */
  @Throttle({ default: { limit: 30, ttl: TEN_MINUTES } })
  @Post(':orderId/documents')
  complete(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string, @Body({ schema: uploadCompleteSchema }) body: UploadComplete) {
    return this.documents.completeUpload(user.id, orderId, body.uploadToken);
  }

  @Throttle({ default: { limit: 60, ttl: TEN_MINUTES } })
  @Get(':orderId/documents/:documentId/download')
  download(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string, @Param('documentId', id) documentId: string) {
    return this.documents.downloadUrl(user, orderId, documentId);
  }

  /** Only an unpaid order (frees one of the 10 unpaid-order places). */
  @Post(':orderId/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string) {
    return this.actions.cancelByCustomer(user.id, orderId);
  }

  /** The draft as a print-ready PDF (a copy for the customer; marked until approved). */
  @Throttle({ default: { limit: 60, ttl: HOUR } })
  @Get(':orderId/drafts/:draftId/pdf')
  async draftPdf(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string, @Param('draftId', id) draftId: string, @Res() reply: FastifyReply) {
    sendPdf(reply, await this.drafts.pdf({ id: user.id, role: 'CUSTOMER' }, orderId, draftId));
  }

  @Post(':orderId/drafts/:draftId/approve')
  @HttpCode(200)
  approveDraft(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string, @Param('draftId', id) draftId: string) {
    return this.drafts.approve(user.id, orderId, draftId);
  }

  @Throttle({ default: { limit: 20, ttl: HOUR } })
  @Post(':orderId/drafts/:draftId/request-changes')
  @HttpCode(200)
  requestChanges(
    @CurrentUser() user: AuthUser,
    @Param('orderId', id) orderId: string,
    @Param('draftId', id) draftId: string,
    @Body({ schema: requestDraftChangesSchema }) body: RequestDraftChanges,
  ) {
    return this.drafts.requestChanges(user.id, orderId, draftId, body.message);
  }
}

/** Admin: orders and document review. Every view of personal data and every decision is audited. */
@Roles('ADMIN')
@Controller('admin')
export class AdminOrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly documents: DocumentsService,
    private readonly drafts: DraftsService,
    private readonly actions: OrderActionsService,
  ) {}

  /** Print-ready PDF of any version; `topSpaceMm` leaves room for the e-stamp header. Audited. */
  @Get('orders/:orderId/drafts/:draftId/pdf')
  async draftPdf(
    @CurrentUser() user: AuthUser,
    @Param('orderId', id) orderId: string,
    @Param('draftId', id) draftId: string,
    @Query({ schema: draftPdfQuerySchema }) q: DraftPdfQuery,
    @Res() reply: FastifyReply,
  ) {
    sendPdf(reply, await this.drafts.pdf({ id: user.id, role: 'ADMIN' }, orderId, draftId, q.topSpaceMm));
  }

  @Post('orders/:orderId/drafts')
  createDraft(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string, @Body({ schema: createDraftSchema }) body: CreateDraft) {
    return this.drafts.create(user, orderId, body);
  }

  /** Finish the current manual step (send the stage the screen shows; a stale screen is refused). */
  @Post('orders/:orderId/advance')
  @HttpCode(200)
  advance(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string, @Body({ schema: advanceStageSchema }) body: AdvanceStage) {
    return this.actions.advance(user, orderId, body.fromStageKey);
  }

  @Post('orders/:orderId/hold')
  @HttpCode(200)
  hold(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string, @Body({ schema: holdOrderSchema }) body: HoldOrder) {
    return this.actions.hold(user, orderId, body.reason);
  }

  @Post('orders/:orderId/resume')
  @HttpCode(200)
  resume(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string) {
    return this.actions.resume(user, orderId);
  }

  @Post('orders/:orderId/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string, @Body({ schema: cancelOrderSchema }) body: CancelOrder) {
    return this.actions.cancel(user, orderId, body.reason);
  }

  @Get('orders')
  list(@Query({ schema: adminOrderListQuerySchema }) q: AdminOrderListQuery) {
    return this.orders.listForAdmin(q);
  }

  /** How many orders are in each state (the tabs above the list). */
  @Get('order-counts')
  counts() {
    return this.orders.countsForAdmin();
  }

  @Get('orders/:orderId')
  detail(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string) {
    return this.orders.detailForAdmin(user, orderId);
  }

  @Get('orders/:orderId/documents/:documentId/download')
  download(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string, @Param('documentId', id) documentId: string) {
    return this.documents.downloadUrl(user, orderId, documentId);
  }

  @Get('documents/review-queue')
  queue(@Query({ schema: pageQuerySchema }) q: PageQuery) {
    return this.documents.reviewQueue(q);
  }

  @Post('documents/:documentId/verify')
  @HttpCode(200)
  verify(@CurrentUser() user: AuthUser, @Param('documentId', id) documentId: string) {
    return this.documents.verify(user, documentId);
  }

  @Post('documents/:documentId/reject')
  @HttpCode(200)
  reject(@CurrentUser() user: AuthUser, @Param('documentId', id) documentId: string, @Body({ schema: rejectDocumentSchema }) body: RejectDocument) {
    return this.documents.reject(user, documentId, body.reason);
  }
}
