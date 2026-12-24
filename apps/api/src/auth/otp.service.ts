import { BadRequestException, HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { OtpChannel, OtpPurpose } from '@naamsaathi/db';
import { ENV, type Env } from '../config/env.js';
import { CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';

export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_SECONDS = 30;
const OTP_WINDOW_MS = 10 * 60_000;
const OTP_MAX_PER_WINDOW = 3;

const invalid = () => new BadRequestException('Invalid or expired code');

export interface CheckedOtp {
  id: string;
  targetBidx: Uint8Array;
}

/** One-time codes: stored as HMACs, expire, limited tries, resend cooldown, per-recipient cap. */
@Injectable()
export class OtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async issue(args: {
    targetBidx: Uint8Array<ArrayBuffer>;
    purpose: OtpPurpose;
    channel: OtpChannel;
    ipBidx: Uint8Array<ArrayBuffer> | null;
  }): Promise<{ challengeId: string; code: string; expiresAt: Date }> {
    // Uses index otp_challenges(target_bidx, purpose, created_at DESC); reads 3 rows at most.
    const recent = await this.prisma.db.otpChallenge.findMany({
      where: { targetBidx: args.targetBidx, purpose: args.purpose, createdAt: { gte: new Date(Date.now() - OTP_WINDOW_MS) } },
      select: { createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: OTP_MAX_PER_WINDOW,
    });
    if (recent.length >= OTP_MAX_PER_WINDOW) {
      throw new HttpException('Too many codes requested. Please try again in a few minutes.', HttpStatus.TOO_MANY_REQUESTS);
    }
    if (recent[0] && Date.now() - recent[0].createdAt.getTime() < OTP_RESEND_SECONDS * 1000) {
      throw new HttpException('Please wait a few seconds before asking for a new code.', HttpStatus.TOO_MANY_REQUESTS);
    }

    const code = this.crypto.newOtp();
    const row = await this.prisma.db.otpChallenge.create({
      data: {
        targetBidx: args.targetBidx,
        purpose: args.purpose,
        channel: args.channel,
        codeHash: this.crypto.hashOtp(args.targetBidx, code),
        expiresAt: new Date(Date.now() + this.env.OTP_TTL_SECONDS * 1000),
        ipBidx: args.ipBidx,
      },
      select: { id: true, expiresAt: true },
    });
    return { challengeId: row.id, code, expiresAt: row.expiresAt };
  }

  /**
   * Checks the code without using it up, so the caller can still ask for consent and retry.
   * A wrong code counts as an attempt.
   */
  async check(args: {
    challengeId: string;
    purpose: OtpPurpose;
    code: string;
    expectedTargetBidx?: Uint8Array;
  }): Promise<CheckedOtp> {
    const c = await this.prisma.db.otpChallenge.findUnique({
      where: { id: args.challengeId },
      select: { id: true, targetBidx: true, purpose: true, codeHash: true, attempts: true, expiresAt: true, consumedAt: true },
    });
    if (!c || c.purpose !== args.purpose || c.consumedAt || c.expiresAt.getTime() <= Date.now() || c.attempts >= OTP_MAX_ATTEMPTS) {
      throw invalid();
    }
    if (args.expectedTargetBidx && !this.crypto.equal(c.targetBidx, args.expectedTargetBidx)) throw invalid();

    if (!this.crypto.equal(this.crypto.hashOtp(c.targetBidx, args.code), c.codeHash)) {
      await this.prisma.db.otpChallenge.updateMany({
        where: { id: c.id, attempts: { lt: OTP_MAX_ATTEMPTS } },
        data: { attempts: { increment: 1 } },
      });
      throw invalid();
    }
    return { id: c.id, targetBidx: c.targetBidx };
  }

  /** Marks the code as used. Safe against two requests racing with the same code. */
  async consume(challengeId: string): Promise<void> {
    const used = await this.prisma.db.otpChallenge.updateMany({
      where: { id: challengeId, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (used.count !== 1) throw invalid();
  }
}
