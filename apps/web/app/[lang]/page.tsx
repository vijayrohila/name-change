import { documentsForCase, INDIAN_STATES } from '@naamsaathi/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Fa, Tile } from '@/components/fa';
import { DocsChecklist, type ChecklistCase } from '@/components/home/docs-checklist';
import { HeroArt } from '@/components/home/hero-art';
import { HowSlider } from '@/components/home/how-slider';
import { HomeMotion } from '@/components/home/motion';
import { StatesMarquee } from '@/components/home/states-marquee';
import { JsonLd } from '@/components/json-ld';
import { PlanCards } from '@/components/plan-cards';
import { ServiceCard } from '@/components/service-card';
import { getService, listServices } from '@/lib/catalogue';
import type { FaName } from '@/lib/fa';
import { dictionary, href, isLang, pick, rupees, type Lang } from '@/lib/i18n';
import { PLACES } from '@/lib/places';
import { absolute, pageMetadata, SITE_URL } from '@/lib/seo';
import { contactDetails } from '@/lib/site-pages';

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

/** Icon and colours of each kind of name change (as in the approved design). */
const CASE_ICON: Record<string, FaName> = {
  adult: 'user',
  marriage: 'heart',
  divorce: 'heart-crack',
  minor: 'child',
  spelling: 'spell-check',
  govt: 'building-columns',
  religion: 'hands-praying',
  gender: 'venus-mars',
};
/** The icon of each document, as in the approved design; anything new gets a plain file icon. */
const DOC_ICON: Record<string, FaName> = {
  id_proof_old_name: 'address-card',
  id_proof: 'address-card',
  photos: 'image-portrait',
  photo: 'image-portrait',
  address_proof: 'house',
  marriage_certificate: 'certificate',
  spouse_id: 'id-badge',
  divorce_decree: 'scale-balanced',
  birth_certificate: 'baby',
  parents_ids: 'user-group',
  correct_spelling_doc: 'spell-check',
  wrong_spelling_doc: 'file-circle-xmark',
  correct_detail_proof: 'file-circle-check',
  wrong_detail_doc: 'file-circle-xmark',
  department_noc: 'building-columns',
  conversion_certificate: 'hands-praying',
  medical_certificate: 'file-medical',
  current_ids: 'id-card',
  gazette_copy: 'newspaper',
  landlord_id: 'id-badge',
  tenant_id: 'id-badge',
  ownership_proof: 'house-chimney',
};
const docIcon = (key: string): FaName => DOC_ICON[key] ?? 'file-lines';
const STEP_LOOK: { icon: FaName; g: [string, string] }[] = [
  { icon: 'hand-pointer', g: ['#7c6cff', '#3d38a8'] },
  { icon: 'cloud-arrow-up', g: ['#3bc9db', '#1c7ed6'] },
  { icon: 'file-signature', g: ['#ff8a5c', '#e2401f'] },
  { icon: 'truck-fast', g: ['#38d9a9', '#0ca678'] },
  { icon: 'award', g: ['#fcc419', '#f08c00'] },
];
const d = (v: string): React.CSSProperties => ({ '--d': v }) as React.CSSProperties;

export default async function Home({ params }: Props) {
  const { lang: l } = await params;
  if (!isLang(l)) notFound();
  const lang: Lang = l;
  const t = dictionary(lang);
  const [services, gazette] = await Promise.all([listServices(), getService('gazette')]);
  const nameChange = services.filter((s) => s.group === 'NAME_CHANGE');
  const legal = services.filter((s) => s.group === 'LEGAL_DOCUMENTS');
  const to = (p: string) => href(lang, p);
  const contact = contactDetails();
  const wa = contact.whatsapp;
  const waText = wa ? `+${wa.slice(0, 2)} ${wa.slice(2, 7)} ${wa.slice(7)}` : '';
  const cases = gazette?.caseTypes ?? [];
  const caseLabel = (key: string) => pick(cases.find((c) => c.key === key)?.label, lang);
  const standard = gazette?.plans.find((p) => p.code === 'standard') ?? gazette?.plans[0];
  const stages = gazette?.stages ?? [];
  const docsFor = (key: string) => (gazette ? documentsForCase(gazette.documents, key) : []);
  const states = INDIAN_STATES.filter((s) => s[0] !== 'NRI');

  const checklist: ChecklistCase[] = cases.map((c) => ({
    key: c.key,
    label: pick(c.label, lang),
    hint: pick(c.hint, lang),
    icon: <Fa name={CASE_ICON[c.key] ?? 'user'} />,
    tile: <Tile icon={CASE_ICON[c.key] ?? 'user'} g={['#ff8a5c', '#e2401f']} />,
    docs: docsFor(c.key).map((doc) => ({
      key: doc.key,
      label: pick(doc.label, lang),
      hint: pick(doc.hint, lang),
      icon: <Fa name={docIcon(doc.key)} />,
      extra: Boolean(doc.caseTypes),
      optional: Boolean(doc.optional),
    })),
  }));

  const bar = (x: string) => (
    <div className="mbar">
      <i className="d" />
      <i className="d" />
      <i className="d" />
      <b>{x}</b>
    </div>
  );
  const common = gazette ? documentsForCase(gazette.documents, null) : [];
  const mocks: React.ReactNode[] = [
    <div className="mock" key="m0">
      {bar('naamsaathi.com')}
      <div className="mb">
        <b>{t.qsType}</b>
        <div className="mopts" style={{ marginTop: 12 }}>
          {['adult', 'marriage', 'minor', 'spelling'].map((k) => (
            <div key={k} className={k === 'marriage' ? 'on' : undefined}>
              <Fa name={CASE_ICON[k]!} />
              {caseLabel(k)}
            </div>
          ))}
        </div>
        {standard ? (
          <div className="mprice">
            <span>{pick(standard.name, lang)}</span>
            <span>{rupees(standard.pricePaise, lang)} + GST</span>
          </div>
        ) : null}
      </div>
    </div>,
    <div className="mock" key="m1">
      {bar(t.mDocs)}
      <div className="mb">
        {[...common.slice(0, 2).map((x) => [x, true] as const), ...docsFor('marriage').filter((x) => x.caseTypes).slice(0, 1).map((x) => [x, false] as const)].map(([doc, ok]) => (
          <div className="mrow" key={doc.key}>
            <span className="di">
              <Fa name={docIcon(doc.key)} />
            </span>
            <div>
              {pick(doc.label, lang).slice(0, 38)}
              {ok ? null : (
                <div className="upbar">
                  <i />
                </div>
              )}
            </div>
            {ok ? (
              <span className="pill ok">
                <Fa name="check" /> {t.verifiedS}
              </span>
            ) : (
              <span className="pill warn">{t.uploading}</span>
            )}
          </div>
        ))}
      </div>
    </div>,
    <div className="mock" key="m2">
      {bar(t.affH)}
      <div className="mb">
        <div className="paper">
          <b>AFFIDAVIT</b>
          <div className="ln" style={{ width: '92%' }} />
          <div className="ln" style={{ width: '80%' }} />
          <div className="ln" style={{ width: '88%' }} />
          <div className="paper-line">
            I, PRIYA KUMARI … <b>PRIYA SHARMA</b>
          </div>
          <div className="ln" style={{ width: '70%' }} />
          <div className="ln" style={{ width: '84%' }} />
        </div>
        <div className="mbtns">
          <span className="p">
            <Fa name="check" /> {t.approveB}
          </span>
          <span>
            <Fa name="pen" /> {t.reqChange}
          </span>
        </div>
      </div>
    </div>,
    <div className="mock" key="m3">
      {bar(`${t.yourCase} · NS-1024`)}
      <div className="mb">
        <ul className="mtrk">
          {stages.slice(3, 8).map((st, j) => (
            <li key={st.key} className={j < 2 ? 'd' : j === 2 ? 'c' : undefined}>
              <span className="s">{j < 2 ? <Fa name="check" /> : j + 4}</span>
              {pick(st.label, lang)}
            </li>
          ))}
        </ul>
        <div className="wab">
          <Fa name="mobile-screen-button" />
          <span>{t.notif}</span>
        </div>
      </div>
    </div>,
    <div className="mock" key="m4">
      {bar(t.dlGz)}
      <div className="mb">
        <div className="pdf">
          <Fa name="file-pdf" />
          <div className="pdf-name">
            <b>Gazette_Priya_Sharma.pdf</b>
            <div className="small mut">PDF · 1.2 MB</div>
          </div>
          <span className="pill ok">
            <Fa name="download" />
          </span>
        </div>
        <div className="small mut" style={{ marginTop: 16 }}>
          {t.nextIds}
        </div>
        <div className="idc">
          {(lang === 'hi' ? ['आधार', 'PAN', 'पासपोर्ट', 'बैंक खाता'] : ['Aadhaar', 'PAN', 'Passport', 'Bank account']).map((x) => (
            <span className="pill" key={x}>
              <Fa name="id-card" /> {x}
            </span>
          ))}
        </div>
      </div>
    </div>,
  ];
  const slideName = (i: number) => t.slN.replace('{n}', String(i + 1)).replace('{m}', String(t.steps.length));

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

      <section className="band hero">
        <div className="in">
          <div>
            <span className="tag an">
              <span className="dot" aria-hidden /> {t.tag}
            </span>
            <h1 className="an" style={d('.08s')}>
              {t.h1}
            </h1>
            <p className="lead an" style={d('.16s')}>
              {t.lead}
            </p>
            {cases.length ? (
              <form className="qs an" style={d('.24s')} action={to('/order/gazette')} method="get">
                <div>
                  <label htmlFor="qs-type">{t.qsType}</label>
                  <select id="qs-type" name="case" defaultValue="marriage">
                    {cases.map((c) => (
                      <option key={c.key} value={c.key}>
                        {pick(c.label, lang)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="qs-st">{t.qsSt}</label>
                  <select id="qs-st" name="state" defaultValue="">
                    <option value="">{t.selState}</option>
                    {states.map(([code, en, hi]) => (
                      <option key={code} value={code}>
                        {lang === 'hi' ? hi : en}
                      </option>
                    ))}
                  </select>
                </div>
                <button className="btn" type="submit">
                  {t.qsBtn} <Fa name="arrow-right" />
                </button>
              </form>
            ) : null}
            <div className="ticks an" style={d('.32s')}>
              {[t.tk1, t.tk2, t.tk3, t.tk4].map((x) => (
                <span key={x}>
                  <Fa name="circle-check" />
                  {x}
                </span>
              ))}
            </div>
          </div>
          <HeroArt t={t} />
        </div>
      </section>

      <div className="kpiw">
        <div className="kpis rv">
          {(
            [
              [String(services.length), t.k1, 'layer-group', ['#7c6cff', '#3d38a8']],
              [String(PLACES.length), t.k2, 'map-location-dot', ['#ff8a5c', '#e2401f']],
              ['100%', t.k3, 'laptop', ['#3bc9db', '#1c7ed6']],
              [`2${t.kMin}`, t.k4, 'stopwatch', ['#38d9a9', '#0ca678']],
            ] as const
          ).map(([n, label, icon, g]) => (
            <div className="kpi" key={label}>
              <Tile icon={icon} g={g} />
              <div>
                <b>
                  <span data-n={parseInt(n, 10)} data-s={n.replace(/^\d+/, '')}>
                    {n}
                  </span>
                </b>
                <span className="kl">{label}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <section className="band" id="services" aria-labelledby="svc-h">
        <div className="in">
          <div className="head rv">
            <span className="kick">
              <Fa name="briefcase" /> {t.svK}
            </span>
            <h2 id="svc-h">{t.svH}</h2>
            <p>{t.svP}</p>
          </div>
          <div className="grp rv">
            <h3>{t.g1}</h3>
            <span className="mut">{t.g1s}</span>
          </div>
          <div className="svcs">
            {nameChange.map((s, i) => (
              <ServiceCard key={s.id} s={s} lang={lang} t={t} main={s.id === 'gazette'} reveal={i} />
            ))}
            {wa ? (
              <a className="svc ask rv" style={d('.24s')} href={`https://wa.me/${wa}`} rel="noopener">
                <Tile icon="whatsapp" g={['#40c057', '#2b8a3e']} />
                <b>{t.askH}</b>
                <span className="ds">{t.askP}</span>
                <div className="ft">
                  <em>{waText}</em>
                  <span className="go">
                    {t.askB} <Fa name="arrow-right" />
                  </span>
                </div>
              </a>
            ) : null}
          </div>
          <div className="grp rv">
            <h3>{t.g2}</h3>
            <span className="mut">{t.g2s}</span>
          </div>
          <div className="svcs">
            {legal.map((s, i) => (
              <ServiceCard key={s.id} s={s} lang={lang} t={t} reveal={i} />
            ))}
          </div>
          <p className="small mut" style={{ marginTop: 16 }}>
            {t.samplePrices}
          </p>
        </div>
      </section>

      <StatesMarquee t={t} lang={lang} />

      <section className="band how" id="how" aria-labelledby="how-h">
        <div className="in">
          <div className="head rv">
            <span className="kick">
              <Fa name="route" /> {t.howK}
            </span>
            <h2 id="how-h">{t.howH}</h2>
            <p>{t.howP}</p>
          </div>
          <HowSlider
            label={t.howH}
            prev={t.slPrev}
            next={t.slNext}
            goTo={t.slGo}
            slides={t.steps.map((s, i) => ({
              name: slideName(i),
              body: (
                <>
                  <div>
                    <div className="sn">
                      <Tile icon={STEP_LOOK[i]!.icon} g={STEP_LOOK[i]!.g} /> {slideName(i)}
                    </div>
                    <h3>{s.title}</h3>
                    <p>{s.text}</p>
                    <span className="day">
                      <Fa name="clock" /> {s.when}
                    </span>
                  </div>
                  {mocks[i]}
                </>
              ),
            }))}
          />
        </div>
      </section>

      <section className="band tint" id="why" aria-labelledby="why-h">
        <div className="in">
          <div className="head rv">
            <span className="kick">
              <Fa name="thumbs-up" /> {t.whyK}
            </span>
            <h2 id="why-h">{t.whyH}</h2>
            <p>{t.whyP}</p>
          </div>
          <div className="cmp">
            {t.why.map((w, i) => (
              <div key={w.answer} className="rv" style={d(`${(i % 3) * 0.1}s`)}>
                <div className="bad">
                  <Fa name="circle-xmark" /> {w.problem}
                </div>
                <div className="good">
                  <Fa name="circle-check" />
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

      <section className="band show" id="track" aria-labelledby="sh-h">
        <div className="in">
          <div className="rv">
            <span className="kick">
              <Fa name="location-crosshairs" /> {t.shK}
            </span>
            <h2 id="sh-h">{t.shH}</h2>
            <p className="mut show-p">{t.shP}</p>
            <ul>
              <li>
                <Tile icon="paper-plane" g={['#40c057', '#2b8a3e']} />
                {t.sh1}
              </li>
              <li>
                <Tile icon="mobile-screen-button" g={['#7c6cff', '#3d38a8']} />
                {t.sh2}
              </li>
              <li>
                <Tile icon="file-arrow-down" g={['#ff8a5c', '#e2401f']} />
                {t.sh3}
              </li>
            </ul>
            <Link className="btn" href={to('/track')}>
              {t.shBtn} <Fa name="arrow-right" />
            </Link>
          </div>
          <div className="stage rv" style={d('.15s')} aria-hidden="true">
            <div className="phone">
              <div className="pscr">
                <div className="pb">
                  <b>NS-1024</b>
                  <span className="pill">{t.exampleL}</span>
                  <span className="pill ok">
                    <Fa name="circle" /> {t.live}
                  </span>
                </div>
                <h4>Priya Kumari → Priya Sharma</h4>
                <ol className="ptrk">
                  {stages.map((st, i) => (
                    <li key={st.key} className={i < 5 ? 'd' : i === 5 ? 'c' : undefined}>
                      <span>
                        <Fa name="check" />
                      </span>
                      {pick(st.label, lang)}
                    </li>
                  ))}
                </ol>
              </div>
            </div>
            <div className="notif">
              <span className="wa">
                <Fa name="mobile-screen-button" />
              </span>
              <div>
                <b>{t.notifT}</b>
                {t.notif}
              </div>
            </div>
          </div>
        </div>
      </section>

      {gazette?.plans.length ? (
        <section className="band pricing" id="pricing" aria-labelledby="pr-h">
          <div className="in">
            <div className="head rv">
              <span className="kick">
                <Fa name="tags" /> {t.prK}
              </span>
              <h2 id="pr-h">{t.prH}</h2>
              <p>{t.prP}</p>
            </div>
            <PlanCards plans={gazette.plans} lang={lang} t={t} orderHref={(code) => `${to('/order/gazette')}?plan=${code}`} reveal />
            <p className="small mut" style={{ marginTop: 16 }}>
              {t.priceNote}
            </p>
          </div>
        </section>
      ) : null}

      {checklist.length ? (
        <section className="band" id="docs" aria-labelledby="dc-h">
          <div className="in">
            <div className="head rv">
              <span className="kick">
                <Fa name="folder-open" /> {t.dcK}
              </span>
              <h2 id="dc-h">{t.dcH}</h2>
              <p>{t.dcP}</p>
            </div>
            <DocsChecklist
              cases={checklist}
              initial="marriage"
              labels={{
                group: t.lCase,
                forCase: t.dcFor,
                docOne: t.dcN1,
                docMany: t.dcN,
                common: t.commonTag,
                extra: t.extraTag,
                optional: t.dcOpt,
                tip1: t.tip1,
                tip2: t.tip2,
                start: t.dcStart,
                startBase: to('/order/gazette'),
                icons: {
                  chevron: <Fa name="chevron-right" />,
                  list: <Fa name="list-check" />,
                  check: <Fa name="check" />,
                  plus: <Fa name="plus" />,
                  camera: <Fa name="camera" />,
                  upload: <Fa name="file-arrow-up" />,
                  arrow: <Fa name="arrow-right" />,
                },
              }}
            />
          </div>
        </section>
      ) : null}

      <section className="band tint" id="faq" aria-labelledby="fq-h">
        <div className="in fq">
          <div className="rv">
            <span className="kick">
              <Fa name="circle-question" /> {t.fqK}
            </span>
            <h2 id="fq-h">{t.fqH}</h2>
            {wa ? (
              <div className="help">
                <h3>{t.fqHelp}</h3>
                <p>
                  {t.fqHelpP} {t.hours}
                </p>
                <a href={`https://wa.me/${wa}`} rel="noopener">
                  <b>
                    <Fa name="whatsapp" /> {waText}
                  </b>
                </a>
              </div>
            ) : null}
          </div>
          <div className="rv" style={d('.1s')}>
            {t.faqs.map((f, i) => (
              <details key={f.q} open={i === 0}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="band">
        <div className="in">
          <div className="cta rv">
            <div>
              <h2>{t.ctaH}</h2>
              <p>{t.ctaP}</p>
            </div>
            <div className="bt">
              <Link className="btn white" href={to('/order/gazette')}>
                {t.nStart} <Fa name="arrow-right" />
              </Link>
              <Link className="btn ghost" href={to('/services')}>
                {t.ctaB}
              </Link>
            </div>
          </div>
        </div>
      </section>
      <HomeMotion />
    </main>
  );
}
