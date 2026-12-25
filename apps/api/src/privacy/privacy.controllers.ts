import { Body, Controller, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  createDataRequestSchema,
  dataRequestListQuerySchema,
  marketingConsentSchema,
  processingConsentSchema,
  respondDataRequestSchema,
  uuidSchema,
  type CreateDataRequest,
  type DataRequestListQuery,
  type MarketingConsent,
  type ProcessingConsent,
  type RespondDataRequest,
} from '@naamsaathi/shared';
import { CurrentUser, Roles, type AuthUser } from '../auth/decorators.js';
import type { RequestMeta } from '../auth/session.service.js';
import { ReqMeta } from '../core/request-meta.js';
import { PrivacyService } from './privacy.service.js';

const id = { schema: uuidSchema };
const HOUR = 60 * 60_000;

/** "My orders → Privacy": consent, requests and data access (DPDP). */
@Roles('CUSTOMER')
@Controller('customer/privacy')
export class CustomerPrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @Get()
  summary(@CurrentUser() user: AuthUser) {
    return this.privacy.summary(user.id);
  }

  @Post('consents/marketing')
  @HttpCode(200)
  marketing(@CurrentUser() user: AuthUser, @Body({ schema: marketingConsentSchema }) body: MarketingConsent, @ReqMeta() meta: RequestMeta) {
    return this.privacy.setMarketing(user.id, body, meta);
  }

  @Post('consents/processing')
  @HttpCode(200)
  giveProcessing(@CurrentUser() user: AuthUser, @Body({ schema: processingConsentSchema }) body: ProcessingConsent, @ReqMeta() meta: RequestMeta) {
    return this.privacy.giveProcessing(user.id, body, meta);
  }

  /** As easy as giving it: one call, no form. */
  @Post('consents/processing/withdraw')
  @HttpCode(200)
  withdraw(@CurrentUser() user: AuthUser) {
    return this.privacy.withdrawProcessing(user.id);
  }

  @Throttle({ default: { limit: 10, ttl: HOUR } })
  @Post('requests')
  request(@CurrentUser() user: AuthUser, @Body({ schema: createDataRequestSchema }) body: CreateDataRequest) {
    return this.privacy.createRequest(user.id, body);
  }

  @Throttle({ default: { limit: 5, ttl: HOUR } })
  @Get('export')
  @Header('Content-Disposition', 'attachment; filename="naamsaathi-my-data.json"')
  export(@CurrentUser() user: AuthUser) {
    return this.privacy.exportData(user.id);
  }
}

/** Admin: answer DPDP requests, erase a customer. */
@Roles('ADMIN')
@Controller('admin')
export class AdminPrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @Get('data-requests')
  list(@Query({ schema: dataRequestListQuerySchema }) q: DataRequestListQuery) {
    return this.privacy.listRequests(q);
  }

  @Get('data-requests/:requestId')
  detail(@CurrentUser() user: AuthUser, @Param('requestId', id) requestId: string) {
    return this.privacy.requestDetail(user, requestId);
  }

  @Post('data-requests/:requestId/respond')
  @HttpCode(200)
  respond(@CurrentUser() user: AuthUser, @Param('requestId', id) requestId: string, @Body({ schema: respondDataRequestSchema }) body: RespondDataRequest) {
    return this.privacy.respond(user, requestId, body);
  }

  @Post('customers/:customerId/erase')
  @HttpCode(200)
  erase(@CurrentUser() user: AuthUser, @Param('customerId', id) customerId: string) {
    return this.privacy.eraseCustomer(user, customerId);
  }
}
