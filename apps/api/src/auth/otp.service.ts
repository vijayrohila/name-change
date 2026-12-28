import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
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
  private readonly log = new Logger('Otp');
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

    // A ceiling for the whole system: many numbers from many addresses cannot run up the SMS bill.
    // Index otp_challenges(created_at).
    const lastHour = await this.prisma.db.otpChallenge.count({ where: { createdAt: { gte: new Date(Date.now() - 3_600_000) } } });
    if (lastHour >= this.env.OTP_GLOBAL_HOURLY_MAX) {
      this.log.error(`OTP ceiling reached (${lastHour} codes in the last hour): new codes refused`);
      throw new HttpException('We are receiving too many requests. Please try again in a few minutes.', HttpStatus.TOO_MANY_REQUESTS);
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
    // Take one attempt FIRST, in a single statement: many guesses sent at the same moment cannot
    // all see "attempts < 5" (each one either gets an attempt or is refused). The code is compared
    // only after its attempt is booked.
    const db = this.prisma.db;
    const [c] = await db.$queryRaw<{ id: string; target_bidx: Uint8Array; purpose: string; code_hash: Uint8Array }[]>`
      UPDATE "otp_challenges" SET "attempts" = "attempts" + 1
      WHERE "id" = ${args.challengeId}::uuid AND "attempts" < ${OTP_MAX_ATTEMPTS} AND "consumed_at" IS NULL AND "expires_at" > now()
      RETURNING "id", "target_bidx", "purpose", "code_hash"`;
    if (!c || c.purpose !== args.purpose) throw invalid();
    const targetBidx = new Uint8Array(c.target_bidx);
    if (args.expectedTargetBidx && !this.crypto.equal(targetBidx, args.expectedTargetBidx)) throw invalid();
    if (!this.crypto.equal(this.crypto.hashOtp(targetBidx, args.code), new Uint8Array(c.code_hash))) throw invalid();
    // the right code gives its attempt back (the customer may still be asked for consent and retry)
    await db.otpChallenge.updateMany({ where: { id: c.id, attempts: { gt: 0 } }, data: { attempts: { decrement: 1 } } });
    return { id: c.id, targetBidx };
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
