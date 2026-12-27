import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/json-ld';
import { GUIDES, GUIDES_HUB, guidePath, pickBi } from '@/lib/guides';
import { dictionary, href, isLang, type Lang } from '@/lib/i18n';
import { absolute, breadcrumbs, pageMetadata } from '@/lib/seo';

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  if (!isLang(lang)) return {};
  return pageMetadata({ lang, path: '/guides', title: pickBi(GUIDES_HUB.title, lang), description: pickBi(GUIDES_HUB.description, lang) });
}

export default async function GuidesHub({ params }: Props) {
  const { lang: l } = await params;
  if (!isLang(l)) notFound();
  const lang: Lang = l;
  const t = dictionary(lang);
  const to = (p: string) => href(lang, p);
  const title = pickBi(GUIDES_HUB.title, lang);
  const list = (items: typeof GUIDES) => (
    <ul className="places">
      {items.map((g) => (
        <li key={g.slug}>
          <Link href={to(guidePath(g))}>{pickBi(g.title, lang)}</Link>
        </li>
      ))}
    </ul>
  );
  return (
    <main id="main" className="band">
      <JsonLd
        items={[
          breadcrumbs([{ name: t.home, path: '/' }, { name: title, path: '/guides' }], lang),
          { '@type': 'ItemList', name: title, itemListElement: GUIDES.map((g, i) => ({ '@type': 'ListItem', position: i + 1, name: pickBi(g.title, lang), url: absolute(to(guidePath(g))) })) },
        ]}
      />
      <div className="in">
        <nav className="crumb" aria-label="Breadcrumb">
          <ol>
            <li>
              <Link href={to('/')}>{t.home}</Link>
            </li>
            <li aria-current="page">{title}</li>
          </ol>
        </nav>
        <h1>{title}</h1>
        <p className="lead" style={{ maxWidth: 820 }}>
          {pickBi(GUIDES_HUB.lead, lang)}
        </p>
        <h2 style={{ marginTop: 32 }}>{pickBi(GUIDES_HUB.caseH, lang)}</h2>
        {list(GUIDES.filter((g) => g.caseType))}
        <h2 style={{ marginTop: 32 }}>{pickBi(GUIDES_HUB.moreH, lang)}</h2>
        {list(GUIDES.filter((g) => !g.caseType))}
      </div>
    </main>
  );
}
