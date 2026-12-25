import { NextResponse, type NextRequest } from 'next/server';

/**
 * Runs before every page request:
 * 1. Languages: English lives at "/" (no prefix), Hindi at "/hi/...". Internally every page is
 *    under app/[lang], so "/services" is rewritten to "/en/services". A visitor who types "/en/..."
 *    is redirected to the unprefixed URL, so each page has exactly one English address (SEO).
 * 2. A strict Content-Security-Policy with a fresh nonce per request (docs/STANDARDS.md 1.4):
 *    no inline script runs unless Next.js itself rendered it with this nonce.
 */

const isDev = process.env.NODE_ENV === 'development';

function csp(nonce: string): string {
  const api = process.env['API_URL'] ?? 'http://localhost:4000';
  // where browsers post document uploads (pre-signed S3 forms)
  const uploads = process.env['S3_UPLOAD_ORIGIN'] ?? 'https://naamsaathi-documents.s3.ap-south-1.amazonaws.com';
  return [
    "default-src 'self'",
    // 'strict-dynamic': scripts loaded by a trusted (nonced) script may run, e.g. Razorpay Checkout
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://checkout.razorpay.com${isDev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' ${isDev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    // style="" attributes (progress bars, tile colours) cannot run code
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' ${api} ${uploads} https://api.razorpay.com https://lumberjack.razorpay.com`,
    'frame-src https://api.razorpay.com https://checkout.razorpay.com',
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // "/en" and "/en/..." are not public addresses: send them to the one canonical URL.
  if (pathname === '/en' || pathname.startsWith('/en/')) {
    const url = request.nextUrl.clone();
    url.pathname = pathname.slice(3) || '/';
    return NextResponse.redirect(url, 308);
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const policy = csp(nonce);
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', policy);
  // the address the visitor asked for (the 404 page uses it to pick the language)
  headers.set('x-pathname', pathname);

  const isHindi = pathname === '/hi' || pathname.startsWith('/hi/');
  const response = isHindi
    ? NextResponse.next({ request: { headers } })
    : NextResponse.rewrite(new URL(`/en${pathname === '/' ? '' : pathname}${search}`, request.url), { request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

export const config = {
  matcher: [
    // Pages only: not Next.js files, images, sitemap, robots or icons. Prefetches must pass too,
    // or "/services" would not be rewritten to "/en/services" for them.
    '/((?!_next/static|_next/image|img/|favicon.ico|icon|apple-icon|sitemap.xml|robots.txt|manifest.webmanifest).*)',
  ],
};
