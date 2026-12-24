import type { FastifyReply } from 'fastify';

export const ACCESS_COOKIE = 'ns_at';
export const REFRESH_COOKIE = 'ns_rt';
export const ACCESS_TTL_SECONDS = 15 * 60;

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

/**
 * httpOnly (JavaScript cannot read them), Secure (HTTPS only), SameSite=Strict (not sent with
 * requests started by other sites). The refresh cookie is only sent to /api/auth.
 */
export function setAuthCookies(reply: FastifyReply, t: IssuedTokens, secure: boolean): void {
  reply.setCookie(ACCESS_COOKIE, t.accessToken, {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/api',
    maxAge: ACCESS_TTL_SECONDS,
  });
  reply.setCookie(REFRESH_COOKIE, t.refreshToken, {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/api/auth',
    expires: t.refreshExpiresAt,
  });
}

export function clearAuthCookies(reply: FastifyReply, secure: boolean): void {
  reply.clearCookie(ACCESS_COOKIE, { path: '/api', httpOnly: true, secure, sameSite: 'strict' });
  reply.clearCookie(REFRESH_COOKIE, { path: '/api/auth', httpOnly: true, secure, sameSite: 'strict' });
}
