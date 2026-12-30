import type { NextConfig } from 'next';

/**
 * Plain files (no Node.js server): Caddy serves `out/` at lawyer.naamsaathi.com.
 * The API address is fixed at build time from API_URL in the root .env.
 */
const config: NextConfig = {
  output: 'export',
  // no Next.js badge in the corner while developing
  devIndicators: false,
  trailingSlash: true,
  poweredByHeader: false,
  reactStrictMode: true,
  images: { unoptimized: true },
  // shared staff-panel code is TypeScript source in packages/ui
  transpilePackages: ['@naamsaathi/ui'],
  env: { NEXT_PUBLIC_API_URL: process.env['API_URL'] || 'http://localhost:4000' },
};

export default config;
