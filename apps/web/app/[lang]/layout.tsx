import type { Metadata, Viewport } from 'next';
import { Baloo_2, Mukta } from 'next/font/google';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { ConfirmProvider } from '@naamsaathi/ui/staff/confirm';
import { ApiProvider } from '@/components/client/api-context';
import { SiteFooter, SiteHeader } from '@/components/site-chrome';
import { listServices } from '@/lib/catalogue';
import { dictionary, isLang, LANG_TAG, pick } from '@/lib/i18n';
import { SITE_NAME, SITE_URL } from '@/lib/seo';
import '@naamsaathi/ui/theme.css';

// Self-hosted at build time (no Google request from visitors' browsers), Devanagari included.
const head = Baloo_2({ subsets: ['latin', 'devanagari'], weight: ['600', '700', '800'], variable: '--font-head', display: 'swap' });
const body = Mukta({ subsets: ['latin', 'devanagari'], weight: ['400', '500', '600', '700'], variable: '--font-body', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_NAME, template: `%s | ${SITE_NAME}` },
  applicationName: SITE_NAME,
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: '#1c1960',
  width: 'device-width',
  initialScale: 1,
};

export default async function RootLayout({ children, params }: { children: React.ReactNode; params: Promise<{ lang: string }> }) {
  // Every page is rendered per request: the CSP nonce is new each time (proxy.ts).
  await connection();
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  const t = dictionary(lang);
  const services = await listServices().catch(() => []);

  return (
    <html lang={LANG_TAG[lang]} className={`${head.variable} ${body.variable}`}>
      <body>
        <a className="skip" href="#main">
          {t.skip}
        </a>
        <ApiProvider apiBase={process.env['API_URL'] || 'http://localhost:4000'} lang={lang}>
          <ConfirmProvider>
            <SiteHeader lang={lang} t={t} />
            {children}
            <SiteFooter lang={lang} t={t} services={services.map((s) => ({ id: s.id, group: s.group, name: pick(s.name, lang) }))} />
          </ConfirmProvider>
        </ApiProvider>
      </body>
    </html>
  );
}
