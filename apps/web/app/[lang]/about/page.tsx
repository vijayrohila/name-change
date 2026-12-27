import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/json-ld';
import { dictionary, href, isLang, LANG_TAG } from '@/lib/i18n';
import { absolute, breadcrumbs, pageMetadata, SITE_URL } from '@/lib/seo';
import { ABOUT, pickT } from '@/lib/site-pages';

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  if (!isLang(lang)) return {};
  return pageMetadata({ lang, path: '/about', title: pickT(ABOUT.title, lang), description: pickT(ABOUT.description, lang) });
}

export default async function About({ params }: Props) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  const t = dictionary(lang);
  const to = (p: string) => href(lang, p);
  const title = pickT(ABOUT.title, lang);
  return (
    <main id="main" className="band">
      <JsonLd
        items={[
          breadcrumbs([{ name: t.home, path: '/' }, { name: title, path: '/about' }], lang),
          { '@type': 'AboutPage', name: title, url: absolute(to('/about')), inLanguage: LANG_TAG[lang], about: { '@id': `${SITE_URL}/#org` } },
        ]}
      />
      <div className="in prose">
        <nav className="crumb" aria-label="Breadcrumb">
          <ol>
            <li>
              <Link href={to('/')}>{t.home}</Link>
            </li>
            <li aria-current="page">{title}</li>
          </ol>
        </nav>
        <h1>{title}</h1>
        <p className="lead">{pickT(ABOUT.lead, lang)}</p>
        {ABOUT.sections.map((s) => (
          <section key={s.h.en}>
            <h2>{pickT(s.h, lang)}</h2>
            {s.p ? <p>{pickT(s.p, lang)}</p> : null}
            {s.list ? (
              <ul>
                {s.list.map((x) => (
                  <li key={x.en}>{pickT(x, lang)}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
        <p className="small mut">{t.ftD}</p>
        <p className="small mut">{pickT(ABOUT.company, lang)}</p>
        <p style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Link className="btn" href={to('/services')}>
            {t.ctaB}
          </Link>
          <Link className="btn ghost" href={to('/contact')}>
            {lang === 'hi' ? 'संपर्क करें' : 'Contact us'}
          </Link>
        </p>
      </div>
    </main>
  );
}
