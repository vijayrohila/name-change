import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/json-ld';
import { ServiceCard } from '@/components/service-card';
import { listServices } from '@/lib/catalogue';
import { dictionary, href, isLang, pick } from '@/lib/i18n';
import { absolute, breadcrumbs, pageMetadata } from '@/lib/seo';

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  if (!isLang(lang)) return {};
  const t = dictionary(lang);
  return pageMetadata({ lang, path: '/services', title: t.servicesH1, description: t.servicesLead });
}

export default async function Services({ params }: Props) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  const t = dictionary(lang);
  const services = await listServices();
  const groups = [
    { key: 'NAME_CHANGE', title: t.g1, sub: t.g1s },
    { key: 'LEGAL_DOCUMENTS', title: t.g2, sub: t.g2s },
  ] as const;

  return (
    <main id="main" className="band">
      <JsonLd
        items={[
          breadcrumbs([{ name: t.home, path: '/' }, { name: t.nServices, path: '/services' }], lang),
          { '@type': 'ItemList', itemListElement: services.map((s, i) => ({ '@type': 'ListItem', position: i + 1, url: absolute(href(lang, `/services/${s.id}`)), name: pick(s.name, lang) })) },
        ]}
      />
      <div className="in">
        <div className="head">
          <h1>{t.servicesH1}</h1>
          <p>{t.servicesLead}</p>
        </div>
        {groups.map((g) => (
          <section key={g.key} aria-labelledby={`g-${g.key}`}>
            <div className="grp">
              <h2 id={`g-${g.key}`} style={{ fontSize: 26, margin: 0 }}>
                {g.title}
              </h2>
              <span className="mut">{g.sub}</span>
            </div>
            <div className="svcs">
              {services
                .filter((s) => s.group === g.key)
                .map((s) => (
                  <ServiceCard key={s.id} s={s} lang={lang} t={t} main={s.id === 'gazette'} />
                ))}
            </div>
          </section>
        ))}
        <p className="small mut" style={{ marginTop: 20 }}>
          {t.priceNote} {t.samplePrices}
        </p>
      </div>
    </main>
  );
}
