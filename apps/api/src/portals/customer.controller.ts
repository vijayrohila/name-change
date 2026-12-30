import { Body, ConflictException, Controller, Get, HttpCode, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { pageQuerySchema, updateProfileSchema, verifyEmailSchema, type PageQuery, type UpdateProfile, type VerifyEmail } from '@naamsaathi/shared';
import { OtpService } from '../auth/otp.service.js';
import { NotificationService } from '../messaging/notification.service.js';
import { CurrentUser, Roles, type AuthUser } from '../auth/decorators.js';
import { AAD, AAD_ROW, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { afterCursor, decodeCursor, encodeCursor } from './cursor.js';

@Roles('CUSTOMER')
@Controller('customer')
export class CustomerController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly otp: OtpService,
    private readonly notifications: NotificationService,
  ) {}

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const row = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { nameEnc: true, mobileEnc: true, emailEnc: true, pendingEmailEnc: true, language: true, createdAt: true },
    });
    return {
      id: user.id,
      name: this.crypto.decryptOptional(row.nameEnc, AAD_ROW.userName(user.id)),
      mobile: this.crypto.decryptOptional(row.mobileEnc, AAD_ROW.userMobile(user.id)),
      /** confirmed: messages and invoices go here */
      email: this.crypto.decryptOptional(row.emailEnc, AAD_ROW.userEmail(user.id)),
      /** waiting for its code; nothing is sent here except that code */
      pendingEmail: this.crypto.decryptOptional(row.pendingEmailEnc, AAD_ROW.userPendingEmail(user.id)),
      language: row.language,
      memberSince: row.createdAt,
    };
  }

  /**
   * Name and language are saved at once. A new email is not used until it is confirmed: it waits
   * (encrypted) as the pending email and a 6-digit code goes to it; invoices and updates keep going
   * to the confirmed address until then. Sending the same new email again sends a fresh code.
   */
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @Patch('me')
  async updateMe(@CurrentUser() user: AuthUser, @Body({ schema: updateProfileSchema }) body: UpdateProfile) {
    const db = this.prisma.db;
    let emailVerification: { challengeId: string; expiresAt: Date } | undefined;
    let pendingEmailEnc: Uint8Array<ArrayBuffer> | undefined;
    if (body.email !== undefined) {
      const row = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { emailEnc: true } });
      if (this.crypto.decryptOptional(row.emailEnc, AAD_ROW.userEmail(user.id)) !== body.email) {
        // the code first: a refused request (too many codes) changes nothing
        const issued = await this.otp.issue({ targetBidx: this.crypto.blindIndex('email', body.email), purpose: 'EMAIL_VERIFY', channel: 'EMAIL', ipBidx: null });
        await this.notifications.sendOtp({ channel: 'EMAIL', to: body.email, code: issued.code, purpose: 'EMAIL_VERIFY' });
        emailVerification = { challengeId: issued.challengeId, expiresAt: issued.expiresAt };
        pendingEmailEnc = this.crypto.encryptString(body.email, AAD_ROW.userPendingEmail(user.id));
      }
    }
    await db.user.update({
      where: { id: user.id },
      data: {
        ...(body.name !== undefined && { nameEnc: this.crypto.encryptString(body.name, AAD_ROW.userName(user.id)) }),
        ...(pendingEmailEnc && { pendingEmailEnc }),
        ...(body.language !== undefined && { language: body.language }),
      },
      select: { id: true },
    });
    return { ...(await this.me(user)), ...(emailVerification && { emailVerification }) };
  }

  /** The code from the new email: it becomes the confirmed address. */
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @Post('me/email/verify')
  @HttpCode(200)
  async verifyEmail(@CurrentUser() user: AuthUser, @Body({ schema: verifyEmailSchema }) body: VerifyEmail) {
    const db = this.prisma.db;
    const row = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { pendingEmailEnc: true } });
    const pending = this.crypto.decryptOptional(row.pendingEmailEnc, AAD_ROW.userPendingEmail(user.id));
    if (!pending) throw new ConflictException({ code: 'NO_PENDING_EMAIL', message: 'There is no email waiting to be confirmed.' });
    // the code must belong to this pending address (not to another one the customer tried)
    const ok = await this.otp.check({ challengeId: body.challengeId, purpose: 'EMAIL_VERIFY', code: body.code, expectedTargetBidx: this.crypto.blindIndex('email', pending) });
    await this.otp.consume(ok.id);
    await db.user.update({
      where: { id: user.id },
      data: { emailEnc: this.crypto.encryptString(pending, AAD_ROW.userEmail(user.id)), pendingEmailEnc: null, emailVerifiedAt: new Date() },
      select: { id: true },
    });
    return this.me(user);
  }

  /**
   * "My orders", newest first. Keyset pagination on (created_at, id) uses the index
   * orders(customer_id, created_at DESC); the ownership filter is part of the query itself.
   */
  @Get('orders')
  async orders(@CurrentUser() user: AuthUser, @Query({ schema: pageQuerySchema }) q: PageQuery) {
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    const rows = await this.prisma.db.order.findMany({
      where: {
        customerId: user.id,
        ...(after && afterCursor(after, 'desc')),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      select: {
        id: true,
        caseNumber: true,
        serviceId: true,
        state: true,
        stageKey: true,
        stageIndex: true,
        totalPaise: true,
        paidPaise: true,
        createdAt: true,
        service: { select: { nameEn: true, nameHi: true } },
      },
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((o) => ({
        id: o.id,
        caseNo: `NS-${o.caseNumber}`,
        service: { id: o.serviceId, nameEn: o.service.nameEn, nameHi: o.service.nameHi },
        state: o.state,
        stageKey: o.stageKey,
        stageIndex: o.stageIndex,
        totalPaise: o.totalPaise,
        paidPaise: o.paidPaise,
        createdAt: o.createdAt,
      })),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }
}
