import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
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
 *   marked @AllowPendingPasswordChange until they do.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
  ) {}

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

    if (payload.pwc && !this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_PASSWORD, targets)) {
      throw new ForbiddenException({ code: 'PASSWORD_CHANGE_REQUIRED', message: 'Please set your own password first.' });
    }
    req.user = { id: payload.sub, role: payload.role, sessionId: payload.sid, ...(payload.pwc && { passwordChangeRequired: true }) };
    return true;
  }
}
