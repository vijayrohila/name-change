import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../core/prisma.service.js';
import type { Role } from '@naamsaathi/shared';
import type { FastifyRequest } from 'fastify';
import { ACCESS_COOKIE } from './cookies.js';
import { ALLOW_PENDING_PASSWORD, IS_PUBLIC, ROLES, type AuthUser } from './decorators.js';
import { JWT_AUDIENCE, JWT_ISSUER, type AccessPayload } from './session.service.js';

/**
 * Global guard (docs/STANDARDS.md 1.3):
 * - @Public routes pass;
 * - everything else needs a valid access cookie AND a matching @Roles entry (deny by default);
 * - a staff member who must replace the password someone else gave them can only reach the routes
 *   marked @AllowPendingPasswordChange until they do;
 * - the token's session must still be open and its user active: logout, a password change, an
 *   admin switching someone off or an erasure takes effect within SESSION_CHECK_MS, not when the
 *   15-minute access token runs out. One primary-key lookup, remembered for 30 seconds.
 */
const SESSION_CHECK_MS = 30_000;
const MAX_CACHED = 20_000;
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly live = new Map<string, { ok: boolean; until: number }>();

  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  private async sessionOpen(sid: string, userId: string): Promise<boolean> {
    const now = Date.now();
    const hit = this.live.get(sid);
    if (hit && hit.until > now) return hit.ok;
    const s = await this.prisma.db.session.findUnique({ where: { id: sid }, select: { userId: true, revokedAt: true, expiresAt: true, user: { select: { status: true } } } });
    const ok = !!s && s.userId === userId && !s.revokedAt && s.expiresAt.getTime() > now && s.user.status === 'ACTIVE';
    if (this.live.size >= MAX_CACHED) this.live.clear();
    this.live.set(sid, { ok, until: now + SESSION_CHECK_MS });
    return ok;
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<FastifyRequest & { user?: AuthUser }>();
    const token = req.cookies?.[ACCESS_COOKIE];
    if (!token) throw new UnauthorizedException();

    let payload: AccessPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessPayload>(token, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE });
    } catch {
      throw new UnauthorizedException();
    }

    const allowed = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, targets);
    if (!allowed?.length || !allowed.includes(payload.role)) throw new ForbiddenException();
    if (!(await this.sessionOpen(payload.sid, payload.sub))) throw new UnauthorizedException();

    if (payload.pwc && !this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_PASSWORD, targets)) {
      throw new ForbiddenException({ code: 'PASSWORD_CHANGE_REQUIRED', message: 'Please set your own password first.' });
    }
    req.user = { id: payload.sub, role: payload.role, sessionId: payload.sid, ...(payload.pwc && { passwordChangeRequired: true }) };
    return true;
  }
}
