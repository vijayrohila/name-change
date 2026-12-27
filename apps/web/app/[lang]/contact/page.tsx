import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Icon } from '@/components/icons';
import { JsonLd } from '@/components/json-ld';
import { dictionary, href, isLang, LANG_TAG } from '@/lib/i18n';
import { absolute, breadcrumbs, pageMetadata, SITE_URL } from '@/lib/seo';
import { CONTACT, contactDetails, pickT } from '@/lib/site-pages';

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  if (!isLang(lang)) return {};
  return pageMetadata({ lang, path: '/contact', title: pickT(CONTACT.title, lang), description: pickT(CONTACT.description, lang) });
}

/** "+919876543210" → "+91 98765 43210" */
const showPhone = (p: string) => `${p.slice(0, 3)} ${p.slice(3, 8)} ${p.slice(8)}`;

export default async function Contact({ params }: Props) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  const t = dictionary(lang);
  const to = (p: string) => href(lang, p);
  const c = contactDetails();
  const title = pickT(CONTACT.title, lang);
  const any = c.email || c.phone || c.whatsapp;
  return (
    <main id="main" className="band">
      <JsonLd
        items={[
          breadcrumbs([{ name: t.home, path: '/' }, { name: title, path: '/contact' }], lang),
          {
            '@type': 'ContactPage',
            name: title,
            url: absolute(to('/contact')),
            inLanguage: LANG_TAG[lang],
            about: {
              '@id': `${SITE_URL}/#org`,
              ...(any && {
                contactPoint: {
                  '@type': 'ContactPoint',
                  contactType: 'customer support',
                  areaServed: 'IN',
                  availableLanguage: ['English', 'Hindi'],
                  ...(c.email && { email: c.email }),
                  ...(c.phone && { telephone: c.phone }),
                },
              }),
            },
          },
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
        <p className="lead">{pickT(CONTACT.lead, lang)}</p>

        <section className="card" style={{ padding: 24 }} aria-labelledby="ord-h">
          <h2 id="ord-h" style={{ marginTop: 0 }}>{pickT(CONTACT.orderH, lang)}</h2>
          <p>{pickT(CONTACT.orderP, lang)}</p>
          <Link className="btn" href={to('/my-orders')}>
            <Icon name="user" /> {t.nOrders}
          </Link>
        </section>

        <h2>{pickT(CONTACT.reachH, lang)}</h2>
        {any ? (
          <ul>
            {c.email ? (
              <li>
                {pickT(CONTACT.email, lang)}: <a href={`mailto:${c.email}`}>{c.email}</a>
              </li>
            ) : null}
            {c.phone ? (
              <li>
                {pickT(CONTACT.phone, lang)}: <a href={`tel:${c.phone}`}>{showPhone(c.phone)}</a>
              </li>
            ) : null}
            {c.whatsapp ? (
              <li>
                {pickT(CONTACT.whatsapp, lang)}:{' '}
                <a href={`https://wa.me/${c.whatsapp}`} rel="noopener" target="_blank">
                  +{c.whatsapp.slice(0, 2)} {c.whatsapp.slice(2, 7)} {c.whatsapp.slice(7)}
                </a>
              </li>
            ) : null}
            {c.address ? (
              <li>
                {pickT(CONTACT.address, lang)}: {c.address}
              </li>
            ) : null}
          </ul>
        ) : (
          <p className="pill warn">{pickT(CONTACT.coming, lang)}</p>
        )}
        <p className="small">{t.hours}</p>
        <p className="small mut">
          <Icon name="shield" /> {pickT(CONTACT.safety, lang)}
        </p>

        <h2>{pickT(CONTACT.grievanceH, lang)}</h2>
        <p>{pickT(CONTACT.grievanceP, lang)}</p>
        {c.grievance ? (
          <p>
            {c.grievance.name} · <a href={`mailto:${c.grievance.email}`}>{c.grievance.email}</a>
          </p>
        ) : (
          <p className="small mut">{t.pnGrv}</p>
        )}
      </div>
    </main>
  );
}
