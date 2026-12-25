import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Icon } from '@/components/icons';
import { JsonLd } from '@/components/json-ld';
import { PlanCards } from '@/components/plan-cards';
import { ServiceCard } from '@/components/service-card';
import { getService, listServices } from '@/lib/catalogue';
import { dictionary, href, isLang, pick, type Lang } from '@/lib/i18n';
import { absolute, pageMetadata, SITE_URL } from '@/lib/seo';

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  if (!isLang(lang)) return {};
  const t = dictionary(lang);
  return {
    ...pageMetadata({ lang, path: '/', title: t.h1, description: t.lead }),
    title: { absolute: `NaamSaathi | ${t.h1}` },
  };
}

export default async function Home({ params }: Props) {
  const { lang: l } = await params;
  if (!isLang(l)) notFound();
  const lang: Lang = l;
  const t = dictionary(lang);
  const [services, gazette] = await Promise.all([listServices(), getService('gazette')]);
  const nameChange = services.filter((s) => s.group === 'NAME_CHANGE');
  const legal = services.filter((s) => s.group === 'LEGAL_DOCUMENTS');
  const to = (p: string) => href(lang, p);

  return (
    <main id="main">
      <JsonLd
        items={[
          { '@type': 'WebSite', '@id': `${SITE_URL}/#site`, url: absolute(to('/')), name: 'NaamSaathi', inLanguage: lang === 'hi' ? 'hi-IN' : 'en-IN', publisher: { '@id': `${SITE_URL}/#org` } },
          {
            '@type': 'ItemList',
            name: t.svH,
            itemListElement: services.map((s, i) => ({ '@type': 'ListItem', position: i + 1, url: absolute(to(`/services/${s.id}`)), name: pick(s.name, lang) })),
          },
          { '@type': 'FAQPage', mainEntity: t.faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) },
        ]}
      />

      <section className="hero band">
        <div className="in">
          <div>
            <span className="tag">
              <span className="dot" aria-hidden /> {t.tag}
            </span>
            <h1>{t.h1}</h1>
            <p className="lead">{t.lead}</p>
            <div className="bt" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 24 }}>
              <Link className="btn" href={to('/order/gazette')}>
                {t.nStart} <Icon name="arrowRight" />
              </Link>
              <Link className="btn ghost" href={to('/services')}>
                {t.ctaB}
              </Link>
            </div>
            <div className="ticks">
              {[t.tk1, t.tk2, t.tk3].map((x) => (
                <span key={x}>
                  <Icon name="check" /> {x}
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="band" aria-labelledby="svc-h">
        <div className="in">
          <div className="head">
            <span className="kick">{t.svK}</span>
            <h2 id="svc-h">{t.svH}</h2>
            <p>{t.svP}</p>
          </div>
          <div className="grp">
            <h3>{t.g1}</h3>
            <span className="mut">{t.g1s}</span>
          </div>
          <div className="svcs">
            {nameChange.map((s) => (
              <ServiceCard key={s.id} s={s} lang={lang} t={t} main={s.id === 'gazette'} />
            ))}
          </div>
          <div className="grp">
            <h3>{t.g2}</h3>
            <span className="mut">{t.g2s}</span>
          </div>
          <div className="svcs">
            {legal.map((s) => (
              <ServiceCard key={s.id} s={s} lang={lang} t={t} />
            ))}
          </div>
          <p className="small mut" style={{ marginTop: 16 }}>
            {t.samplePrices}
          </p>
        </div>
      </section>

      <section className="band how" id="how" aria-labelledby="how-h">
        <div className="in">
          <div className="head">
            <span className="kick">{t.howK}</span>
            <h2 id="how-h">{t.howH}</h2>
            <p>{t.howP}</p>
          </div>
          <ol className="cmp" style={{ listStyle: 'none', padding: 0 }}>
            {t.steps.map((s, i) => (
              <li key={s.title}>
                <div className="good">
                  <span className="pill cor">{i + 1}</span>
                  <div>
                    <b>{s.title}</b>
                    <span>{s.text}</span>
                    <p className="small" style={{ marginTop: 8 }}>
                      <Icon name="clock" /> {s.when}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="band tint" aria-labelledby="why-h">
        <div className="in">
          <div className="head">
            <span className="kick">{t.whyK}</span>
            <h2 id="why-h">{t.whyH}</h2>
            <p>{t.whyP}</p>
          </div>
          <div className="cmp">
            {t.why.map((w) => (
              <div key={w.answer}>
                <div className="bad">
                  <Icon name="x" /> {w.problem}
                </div>
                <div className="good">
                  <Icon name="check" />
                  <div>
                    <b>{w.answer}</b>
                    <span>{w.detail}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {gazette?.plans.length ? (
        <section className="band pricing" id="pricing" aria-labelledby="pr-h">
          <div className="in">
            <div className="head">
              <span className="kick">{t.prK}</span>
              <h2 id="pr-h">{t.prH}</h2>
              <p>{t.prP}</p>
            </div>
            <PlanCards plans={gazette.plans} lang={lang} t={t} orderHref={(code) => `${to('/order/gazette')}?plan=${code}`} />
            <p className="small mut" style={{ marginTop: 16 }}>
              {t.priceNote}
            </p>
          </div>
        </section>
      ) : null}

      <section className="band" id="faq" aria-labelledby="fq-h">
        <div className="in fq">
          <div>
            <span className="kick">{t.fqK}</span>
            <h2 id="fq-h">{t.fqH}</h2>
          </div>
          <div>
            {t.faqs.map((f) => (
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
            <h2>{t.ctaH}</h2>
            <p>{t.ctaP}</p>
          </div>
          <div className="bt">
            <Link className="btn white" href={to('/order/gazette')}>
              {t.nStart}
            </Link>
            <Link className="btn ghost" href={to('/services')}>
              {t.ctaB}
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
