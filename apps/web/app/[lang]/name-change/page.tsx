import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/json-ld';
import { dictionary, href, isLang, pick, type Lang } from '@/lib/i18n';
import { placeCopy } from '@/lib/place-copy';
import { PLACES, placePath, type Place } from '@/lib/places';
import { absolute, breadcrumbs, pageMetadata } from '@/lib/seo';

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  if (!isLang(lang)) return {};
  const pc = placeCopy(lang);
  return pageMetadata({ lang, path: '/name-change', title: pc.hubTitle, description: pc.hubDescription });
}

/** Hub of the local pages: every state and union territory, linking to its page. */
export default async function PlacesHub({ params }: Props) {
  const { lang: l } = await params;
  if (!isLang(l)) notFound();
  const lang: Lang = l;
  const t = dictionary(lang);
  const pc = placeCopy(lang);
  const to = (p: string) => href(lang, p);
  const sorted = [...PLACES].sort((a, b) => pick(a.name, lang).localeCompare(pick(b.name, lang), lang === 'hi' ? 'hi' : 'en'));
  const list = (items: Place[]) => (
    <ul className="places">
      {items.map((p) => (
        <li key={p.slug}>
          <Link href={to(placePath(p))}>
            {pick(p.name, lang)} {p.cities.length ? <small>{pc.cityCount(p.cities.length)}</small> : null}
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <main id="main" className="band">
      <JsonLd
        items={[
          breadcrumbs([{ name: t.home, path: '/' }, { name: pc.hubTitle, path: '/name-change' }], lang),
          {
            '@type': 'ItemList',
            name: pc.hubTitle,
            itemListElement: sorted.map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: pc.h1(pick(p.name, lang)), url: absolute(to(placePath(p))) })),
          },
        ]}
      />
      <div className="in">
        <nav className="crumb" aria-label="Breadcrumb">
          <ol>
            <li>
              <Link href={to('/')}>{t.home}</Link>
            </li>
            <li aria-current="page">{pc.hubTitle}</li>
          </ol>
        </nav>
        <h1>{pc.hubTitle}</h1>
        <p className="lead" style={{ maxWidth: 820 }}>
          {pc.hubLead}
        </p>
        <h2 style={{ marginTop: 32 }}>{pc.statesH}</h2>
        {list(sorted.filter((p) => p.kind === 'state'))}
        <h2 style={{ marginTop: 32 }}>{pc.utsH}</h2>
        {list(sorted.filter((p) => p.kind === 'ut'))}
      </div>
    </main>
  );
}
