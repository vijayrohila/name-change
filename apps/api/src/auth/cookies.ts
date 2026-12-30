import type { Role } from '@naamsaathi/shared';
import type { FastifyReply } from 'fastify';

export const ACCESS_COOKIE = 'ns_at';
export const REFRESH_COOKIE = 'ns_rt';
/**
 * Not a credential: "1" while a customer session may exist, so the website asks /customer/me only
 * then (a visitor who never logged in makes no call and sees no 401). Readable by the page script,
 * holds no token and no personal data; the real login stays in the httpOnly cookies above.
 */
export const HINT_COOKIE = 'ns_li';
export const ACCESS_TTL_SECONDS = 15 * 60;

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  /** whose session it is: only a customer's gets the website hint cookie */
  role: Role;
}

export interface CookieOptions {
  secure: boolean;
  /** the website's own domain for the hint cookie (the API is on a sub-domain); none on localhost */
  hintDomain?: string;
}

/** The website's host as the hint cookie's domain: `naamsaathi.com` covers the site and api.naamsaathi.com. */
export function hintDomainFor(webUrl: string): string | undefined {
  const host = new URL(webUrl).hostname;
  return host === 'localhost' || /^[\d.]+$/.test(host) || host.includes(':') ? undefined : host;
}

/**
 * httpOnly (JavaScript cannot read them), Secure (HTTPS only), SameSite=Strict (not sent with
 * requests started by other sites). The refresh cookie is only sent to /api/auth.
 */
export function setAuthCookies(reply: FastifyReply, t: IssuedTokens, o: CookieOptions): void {
  const { secure } = o;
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
  // the hint lives exactly as long as the session can (renewed with every refresh)
  if (t.role === 'CUSTOMER') reply.setCookie(HINT_COOKIE, '1', { httpOnly: false, secure, sameSite: 'lax', path: '/', expires: t.refreshExpiresAt, domain: o.hintDomain });
  else clearHint(reply, o);
}

function clearHint(reply: FastifyReply, o: CookieOptions): void {
  reply.clearCookie(HINT_COOKIE, { path: '/', secure: o.secure, sameSite: 'lax', domain: o.hintDomain });
}

export function clearAuthCookies(reply: FastifyReply, o: CookieOptions): void {
  const { secure } = o;
  reply.clearCookie(ACCESS_COOKIE, { path: '/api', httpOnly: true, secure, sameSite: 'strict' });
  reply.clearCookie(REFRESH_COOKIE, { path: '/api/auth', httpOnly: true, secure, sameSite: 'strict' });
  clearHint(reply, o);
}
