import { ForbiddenException, BadRequestException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Prisma, type Role as DbRole } from '@naamsaathi/db';
import {
  PRIVACY_NOTICE_VERSION,
  type CustomerOtpRequest,
  type CustomerOtpVerify,
  type Role,
  type StaffLogin,
  type StaffVerify,
} from '@naamsaathi/shared';
import { ENV, type Env } from '../config/env.js';
import { uuidv7 } from '../core/ids.js';
import { AAD, AAD_ROW, CryptoService, toBytes } from '../core/crypto.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { PrismaService } from '../core/prisma.service.js';
import type { FastifyRequest } from 'fastify';
import { appOf, hintDomainFor, type CookieOptions, type IssuedTokens } from './cookies.js';
import { OTP_RESEND_SECONDS, OtpService } from './otp.service.js';
import { hashPassword, verifyPassword } from './password.js';
import { SessionService, type RequestMeta } from './session.service.js';

/** wrong passwords from one address before that address is locked out of this account */
const MAX_FAILED_FROM_ADDRESS = 5;
const ADDRESS_LOCK_MS = 15 * 60_000;
/** wrong passwords from all addresses in an hour before the account itself is locked */
const MAX_FAILED_ACCOUNT_HOUR = 50;
const STAFF_ROLES: DbRole[] = ['ADMIN', 'LAWYER'];
const loginFailed = () => new UnauthorizedException('Invalid email or password');

export interface LoginResult {
  user: { id: string; role: Role; passwordChangeRequired?: boolean };
  isNewAccount: boolean;
  tokens: IssuedTokens;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly notifications: NotificationService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ───────────── Customers: mobile OTP ─────────────

  async requestCustomerOtp(body: CustomerOtpRequest, meta: RequestMeta) {
    const { channel, other } = this.notifications.otpChannel(body.channel);
    const { challengeId, code, expiresAt } = await this.otp.issue({
      targetBidx: this.crypto.blindIndex('mobile', body.mobile),
      purpose: 'CUSTOMER_LOGIN',
      channel,
      ipBidx: this.crypto.blindIndex('ip', meta.ip),
    });
    await this.notifications.sendOtp({ channel, to: body.mobile, code });
    // Same answer whether or not the number already has an account.
    // seconds left as well as the time: a countdown in the browser must not depend on its clock
    return { challengeId, expiresAt, expiresInSeconds: Math.max(0, Math.round((expiresAt.getTime() - Date.now()) / 1000)), resendAfterSeconds: OTP_RESEND_SECONDS, channel, otherChannel: other };
  }

  async verifyCustomer(body: CustomerOtpVerify, meta: RequestMeta): Promise<LoginResult> {
    const mobileBidx = this.crypto.blindIndex('mobile', body.mobile);
    const otp = await this.otp.check({
      challengeId: body.challengeId,
      purpose: 'CUSTOMER_LOGIN',
      code: body.code,
      expectedTargetBidx: mobileBidx,
    });

    let user = await this.prisma.db.user.findUnique({ where: { mobileBidx }, select: { id: true, role: true, status: true } });
    if (user && (user.role !== 'CUSTOMER' || user.status !== 'ACTIVE')) throw new UnauthorizedException('Invalid or expired code');

    let isNewAccount = false;
    if (!user) {
      // A correct code was entered, so asking for consent here does not reveal anything to a guesser.
      // The code is not used up yet, so the customer can tick the box and send it again.
      if (!body.consent) {
        throw new BadRequestException({ code: 'CONSENT_REQUIRED', message: 'Please accept the privacy notice to create your account.' });
      }
      if (body.consent.noticeVersion !== PRIVACY_NOTICE_VERSION) {
        throw new BadRequestException({ code: 'NOTICE_OUTDATED', message: 'The privacy notice has changed. Please read it again.' });
      }
      user = await this.createCustomer(body.mobile, mobileBidx, body.consent, meta);
      isNewAccount = true;
    }

    await this.otp.consume(otp.id);
    await this.prisma.db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() }, select: { id: true } });
    const tokens = await this.sessions.issue({ id: user.id, role: 'CUSTOMER' }, meta);
    return { user: { id: user.id, role: 'CUSTOMER' }, isNewAccount, tokens };
  }

  private async createCustomer(
    mobile: string,
    mobileBidx: Uint8Array<ArrayBuffer>,
    consent: NonNullable<CustomerOtpVerify['consent']>,
    meta: RequestMeta,
  ) {
    const consentRow = (purpose: 'PROCESSING' | 'MARKETING') => ({
      purpose,
      noticeVersion: consent.noticeVersion,
      language: consent.language,
      ipEnc: this.crypto.encryptString(meta.ip, AAD.consentIp),
      userAgentEnc: this.crypto.encryptString(meta.userAgent, AAD.consentUserAgent),
    });
    try {
      const id = uuidv7();
      return await this.prisma.db.user.create({
        data: {
          id,
          role: 'CUSTOMER',
          mobileEnc: this.crypto.encryptString(mobile, AAD_ROW.userMobile(id)),
          mobileBidx,
          language: consent.language,
          consents: {
            create: consent.marketing ? [consentRow('PROCESSING'), consentRow('MARKETING')] : [consentRow('PROCESSING')],
          },
        },
        select: { id: true, role: true, status: true },
      });
    } catch (e) {
      // Two first logins at the same moment: the second one finds the account the first created.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const existing = await this.prisma.db.user.findUnique({ where: { mobileBidx }, select: { id: true, role: true, status: true } });
        if (existing?.role === 'CUSTOMER' && existing.status === 'ACTIVE') return existing;
      }
      throw e;
    }
  }

  // ───────────── Admin and lawyers: email + password, then OTP ─────────────

  async staffLogin(body: StaffLogin, meta: RequestMeta) {
    const db = this.prisma.db;
    const emailBidx = this.crypto.blindIndex('email', body.email);
    const ipBidx = this.crypto.blindIndex('ip', meta.ip);
    const now = Date.now();
    // Lockouts count failures by (email, address): a stranger only locks their own address. Only a
    // flood from many addresses (50 an hour) locks the account itself.
    const [user, fromHere, lastHour] = await Promise.all([
      db.user.findUnique({ where: { emailBidx }, select: { id: true, role: true, status: true, passwordHash: true } }),
      db.staffLoginFailure.count({ where: { emailBidx, ipBidx, createdAt: { gte: new Date(now - ADDRESS_LOCK_MS) } } }),
      db.staffLoginFailure.count({ where: { emailBidx, createdAt: { gte: new Date(now - 3_600_000) } } }),
    ]);
    const isStaff = !!user && STAFF_ROLES.includes(user.role);
    // always one Argon2id check (a dummy hash for unknown emails): the answer time reveals nothing
    const passwordOk = await verifyPassword(isStaff ? user!.passwordHash : null, body.password);
    const locked = fromHere >= MAX_FAILED_FROM_ADDRESS || lastHour >= MAX_FAILED_ACCOUNT_HOUR;

    if (!isStaff || !passwordOk || locked || user!.status !== 'ACTIVE') {
      // the same write for every failed attempt, staff email or not
      if (!passwordOk) await db.staffLoginFailure.create({ data: { emailBidx, ipBidx }, select: { id: true } });
      throw loginFailed();
    }

    const { challengeId, code, expiresAt } = await this.otp.issue({
      targetBidx: emailBidx,
      purpose: 'STAFF_2FA',
      channel: 'EMAIL',
      ipBidx,
    });
    await this.notifications.sendOtp({ channel: 'EMAIL', to: body.email, code });
    // seconds left as well as the time: a countdown in the browser must not depend on its clock
    return { challengeId, expiresAt, expiresInSeconds: Math.max(0, Math.round((expiresAt.getTime() - Date.now()) / 1000)), resendAfterSeconds: OTP_RESEND_SECONDS };
  }

  /** `app`: the panel this login is for; an admin does not get a session on the lawyer panel, or the other way round. */
  async staffVerify(body: StaffVerify, meta: RequestMeta, app: Role | null = null): Promise<LoginResult> {
    const otp = await this.otp.check({ challengeId: body.challengeId, purpose: 'STAFF_2FA', code: body.code });
    const user = await this.prisma.db.user.findUnique({
      // the code was sent to this email (its blind index is stored on the challenge)
      where: { emailBidx: toBytes(otp.targetBidx) },
      select: { id: true, role: true, status: true, passwordChangeRequired: true },
    });
    if (!user || !STAFF_ROLES.includes(user.role) || user.status !== 'ACTIVE') throw new UnauthorizedException('Invalid or expired code');

    await this.otp.consume(otp.id);
    if (app && app !== user.role) throw new ForbiddenException({ code: 'WRONG_PANEL', message: 'This account belongs to the other panel.' });
    await this.prisma.db.$transaction([
      this.prisma.db.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
        select: { id: true },
      }),
      this.prisma.db.auditLog.create({
        data: { actorId: user.id, actorRole: user.role, action: 'STAFF_LOGIN', entity: 'user', entityId: user.id, ipBidx: this.crypto.blindIndex('ip', meta.ip) },
        select: { id: true },
      }),
    ]);
    // a successful login clears the wrong passwords typed from this address
    await this.prisma.db.staffLoginFailure.deleteMany({ where: { emailBidx: toBytes(otp.targetBidx), ipBidx: this.crypto.blindIndex('ip', meta.ip) } });
    const role = user.role as Role;
    const tokens = await this.sessions.issue({ id: user.id, role, passwordChangeRequired: user.passwordChangeRequired }, meta);
    return { user: { id: user.id, role, passwordChangeRequired: user.passwordChangeRequired }, isNewAccount: false, tokens };
  }

  // ───────────── Sessions ─────────────

  refresh(refreshToken: string | undefined, meta: RequestMeta): Promise<IssuedTokens> {
    return this.sessions.rotate(refreshToken, meta);
  }

  logout(refreshToken: string | undefined): Promise<void> {
    return this.sessions.revoke(refreshToken);
  }

  /**
   * A staff member changes their own password. Every session (this one too) ends and a fresh one
   * is issued, so the new access token no longer carries the "must change password" mark.
   */
  async changeStaffPassword(user: { id: string; role: Role }, body: { currentPassword: string; newPassword: string }, meta: RequestMeta): Promise<IssuedTokens> {
    const db = this.prisma.db;
    const row = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
    if (!(await verifyPassword(row.passwordHash, body.currentPassword))) {
      // 400, not 401: the person is logged in, only the typed password is wrong (a 401 would sign the panel out)
      throw new BadRequestException({ code: 'WRONG_PASSWORD', message: 'The current password is not correct.' });
    }
    const passwordHash = await hashPassword(body.newPassword);
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, failedLogins: 0, passwordChangeRequired: false }, select: { id: true } });
      await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { actorId: user.id, actorRole: user.role, action: 'PASSWORD_CHANGED', entity: 'user', entityId: user.id }, select: { id: true } });
    });
    return this.sessions.issue({ id: user.id, role: user.role }, meta);
  }

  appOf(req: FastifyRequest): Role | null {
    return appOf(req, this.env);
  }

  get cookieOptions(): CookieOptions {
    return { secure: this.env.NODE_ENV === 'production', hintDomain: hintDomainFor(this.env.WEB_URL) };
  }
}
