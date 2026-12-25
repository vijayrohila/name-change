import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OrderPage } from '@/components/client/pages';
import { dictionary, isLang } from '@/lib/i18n';
import { pageMetadata } from '@/lib/seo';

type Props = { params: Promise<{ lang: string; id: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, id } = await params;
  if (!isLang(lang)) return {};
  const t = dictionary(lang);
  return pageMetadata({ lang, path: `/my-orders/${id}`, title: t.yourOrder, description: t.lgSideP, noindex: true });
}

export default async function Page({ params }: Props) {
  const { lang, id } = await params;
  if (!isLang(lang) || !UUID.test(id)) notFound();
  return (
    <main id="main" className="appv band">
      <div className="in">
        <OrderPage t={dictionary(lang)} id={id} />
      </div>
    </main>
  );
}
