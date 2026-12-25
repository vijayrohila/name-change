import Link from 'next/link';
import { JsonLd } from '@/components/json-ld';
import { dictionary, href, LANG_TAG, type Lang } from '@/lib/i18n';
import { LEGAL_UPDATED, type LegalPage } from '@/lib/legal';
import { absolute, breadcrumbs, SITE_URL } from '@/lib/seo';

/** A legal text page (terms, refund policy): one h1, numbered h2 sections, draft notice. */
export function LegalDoc({ lang, path, page }: { lang: Lang; path: string; page: LegalPage }) {
  const t = dictionary(lang);
  const to = (p: string) => href(lang, p);
  return (
    <main id="main" className="band">
      <JsonLd
        items={[
          breadcrumbs([{ name: t.home, path: '/' }, { name: page.title, path }], lang),
          {
            '@type': 'WebPage',
            name: page.title,
            description: page.description,
            url: absolute(to(path)),
            inLanguage: LANG_TAG[lang],
            dateModified: LEGAL_UPDATED,
            publisher: { '@id': `${SITE_URL}/#org` },
          },
        ]}
      />
      <div className="in prose">
        <nav className="crumb" aria-label="Breadcrumb">
          <ol>
            <li>
              <Link href={to('/')}>{t.home}</Link>
            </li>
            <li aria-current="page">{page.title}</li>
          </ol>
        </nav>
        <h1>{page.title}</h1>
        <p className="pill warn">{t.pnDraft}</p>
        <p className="meta">
          <time dateTime={LEGAL_UPDATED}>{page.updated}</time>
        </p>
        <p>{page.intro}</p>
        {page.sections.map((s, i) => (
          <section key={s.h} aria-labelledby={`s${i + 1}`}>
            <h2 id={`s${i + 1}`}>
              {i + 1}. {s.h}
            </h2>
            {s.p?.map((x) => <p key={x}>{x}</p>)}
            {s.list ? (
              <ul>
                {s.list.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            ) : null}
            {s.link ? (
              <p>
                <Link href={to(s.link[1])}>{s.link[0]}</Link>
              </p>
            ) : null}
          </section>
        ))}
      </div>
    </main>
  );
}
