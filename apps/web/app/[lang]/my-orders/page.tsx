import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MyOrdersPage } from '@/components/client/pages';
import { dictionary, isLang } from '@/lib/i18n';
import { pageMetadata } from '@/lib/seo';

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  if (!isLang(lang)) return {};
  const t = dictionary(lang);
  return pageMetadata({ lang, path: '/my-orders', title: t.myOrdersH1, description: t.lgSideP, noindex: true });
}

export default async function Page({ params }: Props) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  return (
    <main id="main" className="appv band">
      <div className="in">
        <MyOrdersPage t={dictionary(lang)} />
      </div>
    </main>
  );
}
