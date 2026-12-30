import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Role } from '@naamsaathi/shared';
import { AAD, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { ACCESS_TTL_SECONDS, type IssuedTokens } from './cookies.js';

export const JWT_ISSUER = 'naamsaathi-api';
export const JWT_AUDIENCE = 'naamsaathi';

export interface AccessPayload {
  sub: string;
  role: Role;
  sid: string;
  /** set while the staff member must replace a password someone else chose */
  pwc?: true;
}

export interface RequestMeta {
  ip: string;
  userAgent: string;
}

const CUSTOMER_SESSION_MS = 30 * 24 * 3600_000;
const STAFF_SESSION_MS = 12 * 3600_000;

/**
 * Refresh-token sessions with rotation: each refresh replaces the token. If an old (already
 * rotated) token is used again, it was probably stolen, so every session of that user is ended.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly jwt: JwtService,
  ) {}

  async issue(user: { id: string; role: Role; passwordChangeRequired?: boolean }, meta: RequestMeta): Promise<IssuedTokens> {
    const refreshToken = this.crypto.newToken();
    const refreshExpiresAt = new Date(Date.now() + (user.role === 'CUSTOMER' ? CUSTOMER_SESSION_MS : STAFF_SESSION_MS));
    const session = await this.prisma.db.session.create({
      data: {
        userId: user.id,
        tokenHash: this.crypto.hashToken(refreshToken),
        expiresAt: refreshExpiresAt,
        ipEnc: this.crypto.encryptString(meta.ip, AAD.sessionIp),
        userAgentEnc: this.crypto.encryptString(meta.userAgent, AAD.sessionUserAgent),
      },
      select: { id: true },
    });
    const accessToken = await this.signAccess({ sub: user.id, role: user.role, sid: session.id, ...(user.passwordChangeRequired && { pwc: true as const }) });
    return { accessToken, refreshToken, refreshExpiresAt, role: user.role };
  }

  async rotate(refreshToken: string | undefined, meta: RequestMeta): Promise<IssuedTokens> {
    if (!refreshToken) throw new UnauthorizedException();
    const current = await this.prisma.db.session.findUnique({
      where: { tokenHash: this.crypto.hashToken(refreshToken) },
      select: { id: true, userId: true, expiresAt: true, revokedAt: true, user: { select: { role: true, status: true, passwordChangeRequired: true } } },
    });
    if (!current) throw new UnauthorizedException();
    if (current.revokedAt) {
      // Two tabs refreshing at the same moment: the second one simply logs in again later.
      if (Date.now() - current.revokedAt.getTime() < 10_000) throw new UnauthorizedException();
      // Reuse of a rotated token: treat as theft.
      await this.revokeAllForUser(current.userId);
      throw new UnauthorizedException();
    }
    if (current.expiresAt.getTime() <= Date.now() || current.user.status !== 'ACTIVE') throw new UnauthorizedException();

    const revoked = await this.prisma.db.session.updateMany({
      where: { id: current.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (revoked.count !== 1) throw new UnauthorizedException(); // lost a race with another refresh
    return this.issue({ id: current.userId, role: current.user.role, passwordChangeRequired: current.user.passwordChangeRequired }, meta);
  }

  async revoke(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    await this.prisma.db.session.updateMany({
      where: { tokenHash: this.crypto.hashToken(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.db.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private signAccess(payload: AccessPayload): Promise<string> {
    return this.jwt.signAsync({ ...payload }, { expiresIn: ACCESS_TTL_SECONDS, issuer: JWT_ISSUER, audience: JWT_AUDIENCE });
  }
}
