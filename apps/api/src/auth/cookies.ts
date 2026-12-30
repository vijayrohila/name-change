import type { Role } from '@naamsaathi/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Each app has its own login cookies, so one browser can be logged in to the website, the admin
 * panel and the lawyer panel at once, and logging in or out of one leaves the others alone.
 */
export const AUTH_COOKIES: Record<Role, { access: string; refresh: string }> = {
  CUSTOMER: { access: 'ns_web_at', refresh: 'ns_web_rt' },
  ADMIN: { access: 'ns_admin_at', refresh: 'ns_admin_rt' },
  LAWYER: { access: 'ns_lawyer_at', refresh: 'ns_lawyer_rt' },
};
const ROLES_ALL = Object.keys(AUTH_COOKIES) as Role[];

/**
 * The app a request comes from, by the Origin header browsers put on every cross-origin call (page
 * scripts cannot change it). null: not one of our apps' pages (a script, a test, curl).
 */
export function appOf(req: FastifyRequest, urls: { WEB_URL: string; ADMIN_URL: string; LAWYER_URL: string }): Role | null {
  const origin = req.headers.origin;
  if (!origin) return null;
  const is = (url: string) => new URL(url).origin === origin;
  return is(urls.WEB_URL) ? 'CUSTOMER' : is(urls.ADMIN_URL) ? 'ADMIN' : is(urls.LAWYER_URL) ? 'LAWYER' : null;
}

/**
 * The token for one of these roles: the calling app's own cookie, never another app's. Without a
 * known app there must be exactly one candidate, so nobody acts under a login they did not mean.
 */
export function readToken(req: FastifyRequest, kind: 'access' | 'refresh', app: Role | null, roles: readonly Role[] = ROLES_ALL): string | undefined {
  if (app) return roles.includes(app) ? req.cookies?.[AUTH_COOKIES[app][kind]] : undefined;
  const found = new Set(roles.map((r) => req.cookies?.[AUTH_COOKIES[r][kind]]).filter((t): t is string => Boolean(t)));
  return found.size === 1 ? [...found][0] : undefined;
}

/**
 * Not a credential: "1" while a customer session may exist, so the website asks /customer/me only
 * then (a visitor who never logged in makes no call and sees no 401). Readable by the page script,
 * holds no token and no personal data; the real login stays in the httpOnly cookies above.
 */
export const HINT_COOKIE = 'ns_web_in';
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
  const names = AUTH_COOKIES[t.role];
  reply.setCookie(names.access, t.accessToken, {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/api',
    maxAge: ACCESS_TTL_SECONDS,
  });
  reply.setCookie(names.refresh, t.refreshToken, {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/api/auth',
    expires: t.refreshExpiresAt,
  });
  // the hint lives exactly as long as the session can (renewed with every refresh)
  if (t.role === 'CUSTOMER') reply.setCookie(HINT_COOKIE, '1', { httpOnly: false, secure, sameSite: 'lax', path: '/', expires: t.refreshExpiresAt, domain: o.hintDomain });
}

/** Ends the login of one app in this browser; without a known app, of all three. */
export function clearAuthCookies(reply: FastifyReply, app: Role | null, o: CookieOptions): void {
  const { secure } = o;
  for (const role of app ? [app] : ROLES_ALL) {
    reply.clearCookie(AUTH_COOKIES[role].access, { path: '/api', httpOnly: true, secure, sameSite: 'strict' });
    reply.clearCookie(AUTH_COOKIES[role].refresh, { path: '/api/auth', httpOnly: true, secure, sameSite: 'strict' });
    if (role === 'CUSTOMER') reply.clearCookie(HINT_COOKIE, { path: '/', secure, sameSite: 'lax', domain: o.hintDomain });
  }
}
