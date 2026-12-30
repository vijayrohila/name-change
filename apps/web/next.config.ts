import type { NextConfig } from 'next';

/**
 * Security headers for every response. The Content-Security-Policy (with a fresh nonce per
 * request) is set in proxy.ts, because it changes on every request.
 */
const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // camera: customers may photograph documents with the file picker (no live camera access needed)
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(self "https://checkout.razorpay.com" "https://api.razorpay.com")' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
];

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // the server bundle for Docker (node server.js), no full node_modules needed
  output: 'standalone',
  // the shared popup (packages/ui/src/staff/confirm.tsx) is TypeScript source
  transpilePackages: ['@naamsaathi/ui'],
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default config;
