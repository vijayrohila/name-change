import Link from 'next/link';
import { headers } from 'next/headers';
import { dictionary } from '@/lib/i18n';

export const metadata = { robots: { index: false, follow: true } };

export default async function NotFound() {
  // not-found pages get no params: tell the language from the original path
  const path = (await headers()).get('x-pathname') ?? '';
  const lang = path === '/hi' || path.startsWith('/hi/') ? 'hi' : 'en';
  const t = dictionary(lang);
  return (
    <main id="main" className="band">
      <div className="in head">
        <h1>{t.notFoundH}</h1>
        <p>{t.notFoundP}</p>
        <Link className="btn" href={lang === 'hi' ? '/hi' : '/'}>
          {t.home}
        </Link>
      </div>
    </main>
  );
}
