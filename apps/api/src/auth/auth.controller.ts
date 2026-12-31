import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { changePasswordSchema, type ChangePassword } from '@naamsaathi/shared';
import { Throttle } from '@nestjs/throttler';
import {
  customerOtpRequestSchema,
  customerOtpVerifySchema,
  staffLoginSchema,
  staffVerifySchema,
  type CustomerOtpRequest,
  type CustomerOtpVerify,
  type StaffLogin,
  type StaffVerify,
} from '@naamsaathi/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthService } from './auth.service.js';
import { sealKey } from './sealed-body.js';
import { clearAuthCookies, readToken, setAuthCookies } from './cookies.js';
import { AllowPendingPasswordChange, CurrentUser, Public, Roles, type AuthUser } from './decorators.js';
import type { RequestMeta } from './session.service.js';

const TEN_MINUTES = 10 * 60_000;

const metaOf = (req: FastifyRequest): RequestMeta => ({
  ip: req.ip, // real client IP: Fastify trusts the X-Forwarded-For set by Caddy
  userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
});

@Public()
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** The public key login and signup bodies are encrypted with. */
  @Get('key')
  key() {
    return sealKey();
  }

  // ───────────── customers ─────────────

  @Throttle({ default: { limit: 5, ttl: TEN_MINUTES } })
  @Post('customer/otp')
  @HttpCode(200)
  requestCustomerOtp(@Body({ schema: customerOtpRequestSchema }) body: CustomerOtpRequest, @Req() req: FastifyRequest) {
    return this.auth.requestCustomerOtp(body, metaOf(req));
  }

  @Throttle({ default: { limit: 10, ttl: TEN_MINUTES } })
  @Post('customer/verify')
  @HttpCode(200)
  async verifyCustomer(
    @Body({ schema: customerOtpVerifySchema }) body: CustomerOtpVerify,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.auth.verifyCustomer(body, metaOf(req));
    setAuthCookies(reply, result.tokens, this.auth.cookieOptions);
    return { user: result.user, isNewAccount: result.isNewAccount };
  }

  // ───────────── admin and lawyers ─────────────

  @Throttle({ default: { limit: 10, ttl: TEN_MINUTES } })
  @Post('staff/login')
  @HttpCode(200)
  staffLogin(@Body({ schema: staffLoginSchema }) body: StaffLogin, @Req() req: FastifyRequest) {
    return this.auth.staffLogin(body, metaOf(req));
  }

  @Throttle({ default: { limit: 10, ttl: TEN_MINUTES } })
  @Post('staff/verify')
  @HttpCode(200)
  async staffVerify(
    @Body({ schema: staffVerifySchema }) body: StaffVerify,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.auth.staffVerify(body, metaOf(req), this.auth.appOf(req));
    setAuthCookies(reply, result.tokens, this.auth.cookieOptions);
    return { user: result.user };
  }

  // ───────────── sessions ─────────────

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    const app = this.auth.appOf(req);
    try {
      const tokens = await this.auth.refresh(readToken(req, 'refresh', app), metaOf(req));
      setAuthCookies(reply, tokens, this.auth.cookieOptions);
      return { ok: true };
    } catch (e) {
      clearAuthCookies(reply, app, this.auth.cookieOptions);
      throw e;
    }
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    const app = this.auth.appOf(req);
    await this.auth.logout(readToken(req, 'refresh', app));
    clearAuthCookies(reply, app, this.auth.cookieOptions);
    return { ok: true };
  }
}

/** Both staff roles: change your own password (the only thing open until a first password is replaced). */
@Roles('ADMIN', 'LAWYER')
@Controller('staff')
export class StaffAccountController {
  constructor(private readonly auth: AuthService) {}

  @Throttle({ default: { limit: 5, ttl: TEN_MINUTES } })
  @AllowPendingPasswordChange()
  @Post('password')
  @HttpCode(200)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body({ schema: changePasswordSchema }) body: ChangePassword,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const tokens = await this.auth.changeStaffPassword(user, body, metaOf(req));
    setAuthCookies(reply, tokens, this.auth.cookieOptions);
    return { changed: true };
  }
}
