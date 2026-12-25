import { documentsForCase } from '@naamsaathi/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Icon, ServiceTile } from '@/components/icons';
import { JsonLd } from '@/components/json-ld';
import { PlanCards } from '@/components/plan-cards';
import { getService } from '@/lib/catalogue';
import { dictionary, href, isLang, pick, rupees, type Lang } from '@/lib/i18n';
import { absolute, breadcrumbs, pageMetadata, SITE_URL } from '@/lib/seo';

type Props = { params: Promise<{ lang: string; service: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, service } = await params;
  if (!isLang(lang)) return {};
  const s = await getService(service);
  if (!s) return {};
  const t = dictionary(lang);
  const from = s.plans.length ? Math.min(...s.plans.map((p) => p.pricePaise)) : s.basePricePaise;
  return pageMetadata({
    lang,
    path: `/services/${s.id}`,
    title: pick(s.name, lang),
    description: `${pick(s.description, lang)} ${t.from} ${rupees(from, lang)} ${t.plusGst}.`,
  });
}

export default async function ServicePage({ params }: Props) {
  const { lang: l, service } = await params;
  if (!isLang(l)) notFound();
  const lang: Lang = l;
  const s = await getService(service);
  if (!s) notFound();
  const t = dictionary(lang);
  const to = (p: string) => href(lang, p);
  const name = pick(s.name, lang);
  const from = s.plans.length ? Math.min(...s.plans.map((p) => p.pricePaise)) : s.basePricePaise;
  const common = documentsForCase(s.documents, null);
  const stages = s.stages.filter((st) => !st.plans || st.plans.includes(s.plans[1]?.code ?? s.plans[0]?.code ?? ''));
  const unit = s.pricingRules?.unitLabel ? ` ${pick(s.pricingRules.unitLabel, lang)}` : '';

  return (
    <main id="main" className="band">
      <JsonLd
        items={[
          breadcrumbs([{ name: t.home, path: '/' }, { name: t.nServices, path: '/services' }, { name, path: `/services/${s.id}` }], lang),
          {
            '@type': 'Service',
            name,
            description: pick(s.description, lang),
            serviceType: name,
            provider: { '@id': `${SITE_URL}/#org` },
            areaServed: { '@type': 'Country', name: 'India' },
            url: absolute(to(`/services/${s.id}`)),
            offers: (s.plans.length ? s.plans : [{ code: 'standard', name: s.name, pricePaise: s.basePricePaise }]).map((p) => ({
              '@type': 'Offer',
              name: pick(p.name, lang),
              price: (p.pricePaise / 100).toFixed(2),
              priceCurrency: 'INR',
              priceSpecification: { '@type': 'PriceSpecification', price: (p.pricePaise / 100).toFixed(2), priceCurrency: 'INR', valueAddedTaxIncluded: false },
              url: absolute(`${to(`/order/${s.id}`)}${s.plans.length ? `?plan=${p.code}` : ''}`),
            })),
          },
        ]}
      />
      <div className="in">
        <nav className="crumb" aria-label="Breadcrumb">
          <ol>
            <li>
              <Link href={to('/')}>{t.home}</Link>
            </li>
            <li>
              <Link href={to('/services')}>{t.nServices}</Link>
            </li>
            <li aria-current="page">{name}</li>
          </ol>
        </nav>

        <div className="ghead">
          <ServiceTile id={s.id} />
          <div>
            <h1 style={{ marginBottom: 4 }}>{name}</h1>
            <p className="mut" style={{ margin: 0 }}>
              {pick(s.description, lang)}
            </p>
          </div>
        </div>

        <div className="wz">
          <div className="stack-sm">
            {s.plans.length ? (
              <section id="plans" aria-labelledby="plans-h">
                <h2 id="plans-h">{t.plansH}</h2>
                <PlanCards plans={s.plans} lang={lang} t={t} orderHref={(code) => `${to(`/order/${s.id}`)}?plan=${code}`} />
              </section>
            ) : null}

            <section className="card" style={{ padding: 24 }} aria-labelledby="docs-h">
              <h2 id="docs-h" style={{ fontSize: 26 }}>
                {t.docsNeed}
              </h2>
              {s.documents.length === 0 ? (
                <p className="mut">{t.noDocs}</p>
              ) : (
                <>
                  <ul className="inc">
                    {common.map((d) => (
                      <li key={d.key}>
                        <b>{pick(d.label, lang)}</b>
                        {d.optional ? <span className="mut"> {t.optional}</span> : null}
                        {d.hint ? <span className="mut small" style={{ display: 'block' }}>{pick(d.hint, lang)}</span> : null}
                      </li>
                    ))}
                  </ul>
                  {s.caseTypes
                    .map((c) => ({ c, extra: s.documents.filter((d) => d.caseTypes?.includes(c.key)) }))
                    .filter((x) => x.extra.length)
                    .map(({ c, extra }) => (
                      <details key={c.key}>
                        <summary>
                          {t.forCase}: {pick(c.label, lang)}
                        </summary>
                        <ul className="inc">
                          {extra.map((d) => (
                            <li key={d.key}>
                              {pick(d.label, lang)}
                              {d.hint ? <span className="mut small" style={{ display: 'block' }}>{pick(d.hint, lang)}</span> : null}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ))}
                  <p className="small mut">
                    {t.tip1} · {t.tip2}
                  </p>
                </>
              )}
            </section>

            <section className="card" style={{ padding: 24 }} aria-labelledby="steps-h">
              <h2 id="steps-h" style={{ fontSize: 26 }}>
                {t.stepsH}
              </h2>
              <ol className="log">
                {stages.map((st, i) => (
                  <li key={st.key}>
                    <b>{i + 1}.</b> {pick(st.label, lang)}
                  </li>
                ))}
              </ol>
            </section>
          </div>

          <aside className="card sum" style={{ padding: 24, position: 'sticky', top: 90 }} aria-label={t.yourOrder}>
            <p className="kick">{t.from}</p>
            <div className="price" style={{ fontSize: 40, fontFamily: 'var(--font-head)', fontWeight: 800 }}>
              {rupees(from, lang)}
            </div>
            <p className="mut small">
              {t.plusGst}
              {unit}
            </p>
            {s.pricingRules?.govtFeeNote ? <p className="small">{pick(s.pricingRules.govtFeeNote, lang)}</p> : null}
            <Link className="btn" style={{ width: '100%', marginTop: 12 }} href={to(`/order/${s.id}`)}>
              {t.startThis} <Icon name="arrowRight" />
            </Link>
            <p className="small mut" style={{ marginTop: 12 }}>
              <Icon name="shield" /> {t.secure}
            </p>
          </aside>
        </div>
      </div>
    </main>
  );
}
