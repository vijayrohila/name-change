import { Module } from '@nestjs/common';
import { AdminPrivacyController, CustomerPrivacyController } from './privacy.controllers.js';
import { PrivacyService } from './privacy.service.js';
import { RetentionService } from './retention.service.js';

/** DPDP rights and the nightly retention clean-up. */
@Module({
  controllers: [CustomerPrivacyController, AdminPrivacyController],
  providers: [PrivacyService, RetentionService],
  exports: [RetentionService],
})
export class PrivacyModule {}
