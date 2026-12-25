import type { Metadata } from 'next';
import { Baloo_2, Mukta } from 'next/font/google';
import { AdminNav } from '@/components/ui';
import { ApiProvider, PANEL, StaffGate } from '@/lib/api';
import '@naamsaathi/ui/theme.css';
import '@naamsaathi/ui/staff.css';

const head = Baloo_2({ subsets: ['latin'], weight: ['700', '800'], variable: '--font-head', display: 'swap' });
const body = Mukta({ subsets: ['latin', 'devanagari'], weight: ['400', '600', '700'], variable: '--font-body', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'NaamSaathi admin', template: '%s | NaamSaathi admin' },
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" className={`${head.variable} ${body.variable}`}>
      <body>
        <ApiProvider panel={PANEL}>
          <AdminNav />
          <main id="main" className="appv band">
            <div className="in">
              <StaffGate>{children}</StaffGate>
            </div>
          </main>
        </ApiProvider>
      </body>
    </html>
  );
}
