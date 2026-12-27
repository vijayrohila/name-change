import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TrackCase } from '@/components/client/track-case';
import { JsonLd } from '@/components/json-ld';
import { dictionary, href, isLang } from '@/lib/i18n';
import { breadcrumbs, pageMetadata } from '@/lib/seo';
import { pickT, TRACK } from '@/lib/site-pages';

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  if (!isLang(lang)) return {};
  return pageMetadata({ lang, path: '/track', title: pickT(TRACK.title, lang), description: pickT(TRACK.description, lang) });
}

export default async function Track({ params }: Props) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  const t = dictionary(lang);
  const to = (p: string) => href(lang, p);
  const title = pickT(TRACK.title, lang);
  return (
    <main id="main" className="band">
      <JsonLd items={[breadcrumbs([{ name: t.home, path: '/' }, { name: title, path: '/track' }], lang)]} />
      <div className="in prose" style={{ maxWidth: 560 }}>
        <nav className="crumb" aria-label="Breadcrumb">
          <ol>
            <li>
              <Link href={to('/')}>{t.home}</Link>
            </li>
            <li aria-current="page">{title}</li>
          </ol>
        </nav>
        <h1>{title}</h1>
        <p>{pickT(TRACK.lead, lang)}</p>
        <TrackCase
          t={t}
          x={{ caseLabel: pickT(TRACK.caseLabel, lang), open: pickT(TRACK.open, lang), notFound: pickT(TRACK.notFound, lang), bad: pickT(TRACK.bad, lang), all: pickT(TRACK.all, lang) }}
        />
      </div>
    </main>
  );
}
