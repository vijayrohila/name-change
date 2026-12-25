import { documentsForCase } from '@naamsaathi/shared';
import Link from 'next/link';
import type { ServiceDetail } from '@/lib/catalogue';
import { dictionary, href, pick, rupees, type Lang } from '@/lib/i18n';
import { placeCopy } from '@/lib/place-copy';
import { cityPath, commonsUrl, LICENCE_URL, placePath, type City, type Place } from '@/lib/places';
import { absolute, breadcrumbs, SITE_URL } from '@/lib/seo';
import { Icon } from './icons';
import { JsonLd } from './json-ld';
import { PlanCards } from './plan-cards';

/** Lowest price of the Gazette service, for titles and answers. */
export const gazetteFrom = (g: ServiceDetail | null) => (g ? (g.plans.length ? Math.min(...g.plans.map((p) => p.pricePaise)) : g.basePricePaise) : 0);

/**
 * One local landing page: a state (/name-change/<state>) or a city in it (/name-change/<state>/<city>).
 * Server-rendered; prices, documents and timelines come from the live catalogue.
 */
export function PlacePage({ lang, place, city, gazette }: { lang: Lang; place: Place; city?: City; gazette: ServiceDetail | null }) {
  const t = dictionary(lang);
  const pc = placeCopy(lang);
  const to = (p: string) => href(lang, p);
  const state = pick(place.name, lang);
  const here = city ? pick(city.name, lang) : state;
  const where = city ? `${here}, ${state}` : state;
  const path = city ? cityPath(place, city) : placePath(place);
  const price = rupees(gazetteFrom(gazette), lang);
  const timelines = (gazette?.plans ?? []).map((p) => `${pick(p.name, lang)}: ${pick(p.timeline, lang)}`).join('; ');
  const faqs = pc.faqs(here, state, price, timelines);
  const steps = pc.steps(where, state, place.language ? pick(place.language, lang) : null);
  const order = (plan?: string) => `${to('/order/gazette')}?state=${place.code}${plan ? `&plan=${plan}` : ''}`;
  const docs = gazette ? documentsForCase(gazette.documents, null) : [];
  const others = place.cities.filter((x) => x.slug !== city?.slug);

  const crumbs = [
    { name: t.home, path: '/' },
    { name: pc.hubTitle, path: '/name-change' },
    { name: state, path: placePath(place) },
    ...(city ? [{ name: here, path }] : []),
  ];
  const area = city
    ? { '@type': 'City', name: pick(city.name, 'en'), containedInPlace: { '@type': place.kind === 'ut' ? 'AdministrativeArea' : 'State', name: place.name.en } }
    : { '@type': place.kind === 'ut' ? 'AdministrativeArea' : 'State', name: place.name.en, containedInPlace: { '@type': 'Country', name: 'India' } };

  return (
    <main id="main">
      <JsonLd
        items={[
          breadcrumbs(crumbs, lang),
          {
            '@type': 'Service',
            name: pc.h1(here),
            serviceType: pick(gazette?.name, lang) || pc.h1(here),
            provider: { '@id': `${SITE_URL}/#org` },
            areaServed: area,
            url: absolute(to(path)),
            ...(gazette
              ? { offers: { '@type': 'AggregateOffer', priceCurrency: 'INR', lowPrice: (gazetteFrom(gazette) / 100).toFixed(2), offerCount: gazette.plans.length || 1 } }
              : {}),
          },
          { '@type': 'FAQPage', mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) },
        ]}
      />

      <section className="band">
        <div className="in">
          <nav className="crumb" aria-label="Breadcrumb">
            <ol>
              {crumbs.slice(0, -1).map((c) => (
                <li key={c.path}>
                  <Link href={to(c.path)}>{c.name}</Link>
                </li>
              ))}
              <li aria-current="page">{here}</li>
            </ol>
          </nav>
          <div className="place-hero">
            <div>
              <h1>{pc.h1(here)}</h1>
              <p className="lead">{pc.lead(where)}</p>
              {gazette ? (
                <p className="mut">
                  {t.from} <b>{price}</b> {t.plusGst}
                </p>
              ) : null}
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 16 }}>
                <Link className="btn" href={order()}>
                  {pc.start(here)} <Icon name="arrowRight" />
                </Link>
                <Link className="btn ghost" href={to('/services')}>
                  {t.ctaB}
                </Link>
              </div>
            </div>
            {place.photo ? (
              <figure className="place-photo">
                {/* eslint-disable-next-line @next/next/no-img-element -- small static photo, fixed box */}
                <img src={`/img/${place.photo.file}`} alt={pick(place.photo.caption, lang)} width={500} height={375} loading="lazy" decoding="async" />
                <figcaption>
                  {pick(place.photo.caption, lang)} · {pc.photo}: <a href={commonsUrl(place.photo.source)} rel="noopener" target="_blank">{place.photo.author}</a>,{' '}
                  <a href={LICENCE_URL[place.photo.licence]} rel="noopener license" target="_blank">
                    {place.photo.licence}
                  </a>
                </figcaption>
              </figure>
            ) : null}
          </div>
        </div>
      </section>

      <section className="band tint" aria-labelledby="steps-h">
        <div className="in">
          <div className="head">
            <h2 id="steps-h">{pc.stepsH(here)}</h2>
          </div>
          <ol className="cmp" style={{ listStyle: 'none', padding: 0 }}>
            {steps.map((s, i) => (
              <li key={s.title}>
                <div className="good">
                  <span className="pill cor">{i + 1}</span>
                  <div>
                    <b>{s.title}</b>
                    <span>{s.text}</span>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {gazette?.plans.length ? (
        <section className="band pricing" aria-labelledby="pr-h">
          <div className="in">
            <div className="head">
              <h2 id="pr-h">{pc.plansH(here)}</h2>
              <p>{pc.samePrice(here)}</p>
            </div>
            <PlanCards plans={gazette.plans} lang={lang} t={t} orderHref={(code) => order(code)} />
          </div>
        </section>
      ) : null}

      {docs.length ? (
        <section className="band" aria-labelledby="docs-h">
          <div className="in">
            <div className="card" style={{ padding: 24 }}>
              <h2 id="docs-h" style={{ fontSize: 26 }}>
                {pc.docsH}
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
              <p className="small mut">
                {t.tip1} · <Link href={to('/services/gazette')}>{pick(gazette?.name, lang)}</Link>
              </p>
            </div>
          </div>
        </section>
      ) : null}

      {others.length ? (
        <section className="band" aria-labelledby="cities-h">
          <div className="in">
            <h2 id="cities-h">{city ? pc.otherCitiesH(state) : pc.citiesH(state)}</h2>
            {city ? null : <p className="mut">{pc.citiesNote(state)}</p>}
            <ul className="places">
              {others.map((x) => (
                <li key={x.slug}>
                  <Link href={to(cityPath(place, x))}>{pc.h1(pick(x.name, lang))}</Link>
                </li>
              ))}
              {city ? (
                <li>
                  <Link href={to(placePath(place))}>{pc.h1(state)}</Link>
                </li>
              ) : null}
            </ul>
          </div>
        </section>
      ) : null}

      <section className="band" aria-labelledby="fq-h">
        <div className="in fq">
          <div>
            <h2 id="fq-h">{pc.faqH(here)}</h2>
            <p>
              <Link href={to('/name-change')}>{pc.allPlaces}</Link>
            </p>
          </div>
          <div>
            {faqs.map((f) => (
              <details key={f.q}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="band">
        <div className="in cta">
          <div>
            <h2>{pc.start(here)}</h2>
            <p>{t.ctaP}</p>
          </div>
          <div className="bt">
            <Link className="btn white" href={order()}>
              {t.nStart}
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
