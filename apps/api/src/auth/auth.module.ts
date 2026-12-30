import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ENV, type Env } from '../config/env.js';
import { AuthController, StaffAccountController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { OtpService } from './otp.service.js';
import { SessionService } from './session.service.js';
import { UserAwareThrottlerGuard } from './throttler.guard.js';

@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        secret: env.JWT_ACCESS_SECRET,
        signOptions: { algorithm: 'HS256' },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  controllers: [AuthController, StaffAccountController],
  // Order matters: AuthGuard sets req.user, then the throttler counts per user.
  providers: [
    AuthService,
    OtpService,
    SessionService,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: UserAwareThrottlerGuard },
  ],
  // the customer's email confirmation (portals) sends and checks codes too
  exports: [OtpService],
})
export class AuthModule {}
