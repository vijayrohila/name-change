import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { sendPdf } from '../orders/draft-pdf.js';
import { Throttle } from '@nestjs/throttler';
import {
  draftPdfQuerySchema,
  type DraftPdfQuery,
  assignTaskSchema,
  createPayoutSchema,
  declineTaskSchema,
  lawyerListQuerySchema,
  lawyerTaskQuerySchema,
  markPayoutPaidSchema,
  newLawyerSchema,
  updateLawyerSchema,
  resetLawyerPasswordSchema,
  payoutListQuerySchema,
  returnTaskSchema,
  uploadCompleteSchema,
  uploadIntentSchema,
  uuidSchema,
  type AssignTask,
  type CreatePayout,
  type DeclineTask,
  type LawyerListQuery,
  type LawyerTaskQuery,
  type MarkPayoutPaid,
  type NewLawyer,
  type UpdateLawyer,
  type ResetLawyerPassword,
  type PayoutListQuery,
  type ReturnTask,
  type UploadComplete,
  type UploadIntent,
} from '@naamsaathi/shared';
import { CurrentUser, Roles, type AuthUser } from '../auth/decorators.js';
import { LawyersService } from './lawyers.service.js';
import { PayoutsService } from './payouts.service.js';
import { TasksService } from './tasks.service.js';

const id = { schema: uuidSchema };
const TEN_MINUTES = 10 * 60_000;
const resultUploadSchema = uploadIntentSchema.omit({ docTypeKey: true });

/** Admin: lawyers, the work sent to them, and their payouts. */
@Roles('ADMIN')
@Controller('admin')
export class AdminLawyersController {
  constructor(
    private readonly lawyers: LawyersService,
    private readonly tasks: TasksService,
    private readonly payouts: PayoutsService,
  ) {}

  @Post('lawyers')
  create(@CurrentUser() user: AuthUser, @Body({ schema: newLawyerSchema }) body: NewLawyer) {
    return this.lawyers.create(user, body);
  }

  @Get('lawyers')
  list(@Query({ schema: lawyerListQuerySchema }) q: LawyerListQuery) {
    return this.lawyers.list(q);
  }

  /** How many lawyers are active / switched off (the tabs above the list). */
  @Get('lawyer-counts')
  counts() {
    return this.lawyers.counts();
  }

  /** Name, email and status only (no bank details, so not a bank view): for pages like the password reset. */
  @Get('lawyers/:lawyerId/summary')
  summary(@Param('lawyerId', id) lawyerId: string) {
    return this.lawyers.summary(lawyerId);
  }

  @Get('lawyers/:lawyerId')
  detail(@CurrentUser() user: AuthUser, @Param('lawyerId', id) lawyerId: string) {
    return this.lawyers.detail(user, lawyerId);
  }

  @Patch('lawyers/:lawyerId')
  update(@CurrentUser() user: AuthUser, @Param('lawyerId', id) lawyerId: string, @Body({ schema: updateLawyerSchema }) body: UpdateLawyer) {
    return this.lawyers.update(user, lawyerId, body);
  }

  @Throttle({ default: { limit: 10, ttl: TEN_MINUTES } })
  @Post('lawyers/:lawyerId/password')
  @HttpCode(200)
  resetPassword(@CurrentUser() user: AuthUser, @Param('lawyerId', id) lawyerId: string, @Body({ schema: resetLawyerPasswordSchema }) body: ResetLawyerPassword) {
    return this.lawyers.resetPassword(user, lawyerId, body.password);
  }

  @Post('lawyers/:lawyerId/deactivate')
  @HttpCode(200)
  deactivate(@CurrentUser() user: AuthUser, @Param('lawyerId', id) lawyerId: string) {
    return this.lawyers.setActive(user, lawyerId, false);
  }

  @Post('lawyers/:lawyerId/activate')
  @HttpCode(200)
  activate(@CurrentUser() user: AuthUser, @Param('lawyerId', id) lawyerId: string) {
    return this.lawyers.setActive(user, lawyerId, true);
  }

  @Post('orders/:orderId/tasks')
  assign(@CurrentUser() user: AuthUser, @Param('orderId', id) orderId: string, @Body({ schema: assignTaskSchema }) body: AssignTask) {
    return this.tasks.assign(user, orderId, body);
  }

  @Get('orders/:orderId/tasks')
  orderTasks(@Param('orderId', id) orderId: string) {
    return this.tasks.listForOrder(orderId);
  }

  @Get('tasks/:taskId/result/download')
  result(@CurrentUser() user: AuthUser, @Param('taskId', id) taskId: string) {
    return this.tasks.resultDownload(user, taskId);
  }

  @Post('tasks/:taskId/approve')
  @HttpCode(200)
  approve(@CurrentUser() user: AuthUser, @Param('taskId', id) taskId: string) {
    return this.tasks.approve(user, taskId);
  }

  @Post('tasks/:taskId/return')
  @HttpCode(200)
  returnTask(@CurrentUser() user: AuthUser, @Param('taskId', id) taskId: string, @Body({ schema: returnTaskSchema }) body: ReturnTask) {
    return this.tasks.returnToLawyer(user, taskId, body.reason);
  }

  @Post('tasks/:taskId/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('taskId', id) taskId: string) {
    return this.tasks.cancel(user, taskId);
  }

  @Post('payouts')
  createPayout(@CurrentUser() user: AuthUser, @Body({ schema: createPayoutSchema }) body: CreatePayout) {
    return this.payouts.create(user, body);
  }

  @Get('payouts')
  listPayouts(@Query({ schema: payoutListQuerySchema }) q: PayoutListQuery) {
    return this.payouts.list(q);
  }

  @Post('payouts/:payoutId/paid')
  @HttpCode(200)
  paid(@CurrentUser() user: AuthUser, @Param('payoutId', id) payoutId: string, @Body({ schema: markPayoutPaidSchema }) body: MarkPayoutPaid) {
    return this.payouts.markPaid(user, payoutId, body.referenceNo);
  }
}

/** Lawyer panel: own tasks and payouts only. */
@Roles('LAWYER')
@Controller('lawyer')
export class LawyerPanelController {
  constructor(
    private readonly tasks: TasksService,
    private readonly payouts: PayoutsService,
  ) {}

  /** The lawyer's overview: own cases and earnings only. */
  @Get('overview')
  async overview(@CurrentUser() user: AuthUser) {
    const [work, earnings] = await Promise.all([this.tasks.overviewForLawyer(user.id), this.payouts.earnings(user.id)]);
    return { ...work, earnings };
  }

  @Get('tasks')
  list(@CurrentUser() user: AuthUser, @Query({ schema: lawyerTaskQuerySchema }) q: LawyerTaskQuery) {
    return this.tasks.listForLawyer(user.id, q);
  }

  @Get('tasks/:taskId')
  detail(@CurrentUser() user: AuthUser, @Param('taskId', id) taskId: string) {
    return this.tasks.detailForLawyer(user.id, taskId);
  }

  @Post('tasks/:taskId/accept')
  @HttpCode(200)
  accept(@CurrentUser() user: AuthUser, @Param('taskId', id) taskId: string) {
    return this.tasks.accept(user.id, taskId);
  }

  @Post('tasks/:taskId/decline')
  @HttpCode(200)
  decline(@CurrentUser() user: AuthUser, @Param('taskId', id) taskId: string, @Body({ schema: declineTaskSchema }) body: DeclineTask) {
    return this.tasks.decline(user.id, taskId, body.reason);
  }

  @Throttle({ default: { limit: 30, ttl: TEN_MINUTES } })
  @Post('tasks/:taskId/result/upload-url')
  @HttpCode(200)
  uploadUrl(@CurrentUser() user: AuthUser, @Param('taskId', id) taskId: string, @Body({ schema: resultUploadSchema }) body: Omit<UploadIntent, 'docTypeKey'>) {
    return this.tasks.createResultUpload(user.id, taskId, body);
  }

  @Throttle({ default: { limit: 30, ttl: TEN_MINUTES } })
  @Post('tasks/:taskId/result')
  @HttpCode(200)
  submit(@CurrentUser() user: AuthUser, @Param('taskId', id) taskId: string, @Body({ schema: uploadCompleteSchema }) body: UploadComplete) {
    return this.tasks.submitResult(user.id, taskId, body.uploadToken);
  }

  /** An approved draft of the case, print-ready (optionally leaving room for the e-stamp header). */
  @Get('tasks/:taskId/drafts/:draftId/pdf')
  async draftPdf(
    @CurrentUser() user: AuthUser,
    @Param('taskId', id) taskId: string,
    @Param('draftId', id) draftId: string,
    @Query({ schema: draftPdfQuerySchema }) q: DraftPdfQuery,
    @Res() reply: FastifyReply,
  ) {
    sendPdf(reply, await this.tasks.draftPdf(user.id, taskId, draftId, q.topSpaceMm));
  }

  @Get('tasks/:taskId/result/download')
  result(@CurrentUser() user: AuthUser, @Param('taskId', id) taskId: string) {
    return this.tasks.resultDownload(user, taskId);
  }

  @Get('payouts')
  payoutList(@CurrentUser() user: AuthUser, @Query({ schema: payoutListQuerySchema }) q: PayoutListQuery) {
    return this.payouts.list(q, user.id);
  }

  @Get('earnings')
  earnings(@CurrentUser() user: AuthUser) {
    return this.payouts.earnings(user.id);
  }
}
