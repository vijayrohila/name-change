import { documentsForCase } from '@naamsaathi/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Icon } from '@/components/icons';
import { JsonLd } from '@/components/json-ld';
import { getService } from '@/lib/catalogue';
import { findGuide, GUIDES, GUIDES_HUB, guidePath, pickBi } from '@/lib/guides';
import { dictionary, href, isLang, LANG_TAG, pick, rupees, type Lang } from '@/lib/i18n';
import { absolute, breadcrumbs, pageMetadata, SITE_URL } from '@/lib/seo';

type Props = { params: Promise<{ lang: string; slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, slug } = await params;
  const g = findGuide(slug);
  if (!isLang(lang) || !g) return {};
  return { ...pageMetadata({ lang, path: guidePath(g), title: pickBi(g.title, lang), description: pickBi(g.description, lang) }), openGraph: { type: 'article' } };
}

export default async function GuidePage({ params }: Props) {
  const { lang: l, slug } = await params;
  const g = findGuide(slug);
  if (!isLang(l) || !g) notFound();
  const lang: Lang = l;
  const t = dictionary(lang);
  const to = (p: string) => href(lang, p);
  const title = pickBi(g.title, lang);
  const gazette = g.caseType ? await getService('gazette') : null;
  const caseType = gazette?.caseTypes.find((c) => c.key === g.caseType);
  const docs = gazette && caseType ? documentsForCase(gazette.documents, caseType.key) : [];
  const from = gazette ? (gazette.plans.length ? Math.min(...gazette.plans.map((p) => p.pricePaise)) : gazette.basePricePaise) : 0;
  const orderHref = `${to('/order/gazette')}${caseType ? `?case=${caseType.key}` : ''}`;

  return (
    <main id="main" className="band">
      <JsonLd
        items={[
          breadcrumbs([{ name: t.home, path: '/' }, { name: pickBi(GUIDES_HUB.title, lang), path: '/guides' }, { name: title, path: guidePath(g) }], lang),
          {
            '@type': 'Article',
            headline: title,
            description: pickBi(g.description, lang),
            inLanguage: LANG_TAG[lang],
            url: absolute(to(guidePath(g))),
            author: { '@id': `${SITE_URL}/#org` },
            publisher: { '@id': `${SITE_URL}/#org` },
          },
          { '@type': 'FAQPage', mainEntity: g.faqs.map((f) => ({ '@type': 'Question', name: pickBi(f.q, lang), acceptedAnswer: { '@type': 'Answer', text: pickBi(f.a, lang) } })) },
        ]}
      />
      <div className="in prose">
        <nav className="crumb" aria-label="Breadcrumb">
          <ol>
            <li>
              <Link href={to('/')}>{t.home}</Link>
            </li>
            <li>
              <Link href={to('/guides')}>{pickBi(GUIDES_HUB.title, lang)}</Link>
            </li>
            <li aria-current="page">{title}</li>
          </ol>
        </nav>
        <h1>{title}</h1>
        <p className="lead">{pickBi(g.intro, lang)}</p>

        {g.sections.map((s) => (
          <section key={s.h.en}>
            <h2>{pickBi(s.h, lang)}</h2>
            {s.p?.map((x) => <p key={x.en}>{pickBi(x, lang)}</p>)}
            {s.list ? (
              <ol>
                {s.list.map((x) => (
                  <li key={x.en}>{pickBi(x, lang)}</li>
                ))}
              </ol>
            ) : null}
          </section>
        ))}

        {docs.length ? (
          <section className="card" style={{ padding: 24 }} aria-labelledby="docs-h">
            <h2 id="docs-h" style={{ marginTop: 0 }}>
              {pickBi(GUIDES_HUB.docsH, lang)}
            </h2>
            <ul className="inc">
              {docs.map((d) => (
                <li key={d.key}>
                  <b>{pick(d.label, lang)}</b>
                  {d.optional ? <span className="mut"> {t.optional}</span> : null}
                  {d.hint ? <span className="mut small" style={{ display: 'block' }}>{pick(d.hint, lang)}</span> : null}
                </li>
              ))}
            </ul>
            <p style={{ marginTop: 16 }}>
              <Link className="btn" href={orderHref}>
                {pickBi(GUIDES_HUB.start, lang)} <Icon name="arrowRight" />
              </Link>{' '}
              <span className="small mut">
                {t.from} {rupees(from, lang)} {t.plusGst}
              </span>
            </p>
          </section>
        ) : (
          <p>
            <Link className="btn" href={to('/services')}>
              {t.ctaB}
            </Link>
          </p>
        )}

        <h2>{lang === 'hi' ? 'आम सवाल' : 'Questions'}</h2>
        {g.faqs.map((f) => (
          <details key={f.q.en}>
            <summary>{pickBi(f.q, lang)}</summary>
            <p>{pickBi(f.a, lang)}</p>
          </details>
        ))}

        <h2>{pickBi(GUIDES_HUB.related, lang)}</h2>
        <ul>
          {GUIDES.filter((x) => x.slug !== g.slug).map((x) => (
            <li key={x.slug}>
              <Link href={to(guidePath(x))}>{pickBi(x.title, lang)}</Link>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
