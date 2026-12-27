import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OrderWizard } from '@/components/client/order-wizard';
import { ServiceTile } from '@/components/icons';
import { getService } from '@/lib/catalogue';
import { dictionary, isLang, pick } from '@/lib/i18n';
import { pageMetadata } from '@/lib/seo';

type Props = { params: Promise<{ lang: string; service: string }>; searchParams: Promise<{ plan?: string | string[]; state?: string | string[]; case?: string | string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, service } = await params;
  if (!isLang(lang)) return {};
  const s = await getService(service);
  const t = dictionary(lang);
  return pageMetadata({ lang, path: `/order/${service}`, title: `${t.orderH1}: ${s ? pick(s.name, lang) : ''}`, description: t.ctaP, noindex: true });
}

export default async function Page({ params, searchParams }: Props) {
  const { lang, service } = await params;
  if (!isLang(lang)) notFound();
  const s = await getService(service);
  if (!s) notFound();
  const t = dictionary(lang);
  const { plan, state, case: caseKey } = await searchParams;
  const initialState = typeof state === 'string' && /^[A-Z]{2}$/.test(state) ? state : null;
  return (
    <main id="main" className="appv band">
      <div className="in">
        <div className="ghead">
          <ServiceTile id={s.id} />
          <div>
            <h1 style={{ marginBottom: 0 }}>{pick(s.name, lang)}</h1>
            <p className="mut" style={{ margin: 0 }}>{t.ctaP}</p>
          </div>
        </div>
        <OrderWizard service={s} t={t} initialPlan={typeof plan === 'string' ? plan : null} initialState={initialState} initialCase={typeof caseKey === 'string' ? caseKey : null} />
      </div>
    </main>
  );
}
