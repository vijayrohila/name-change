import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LegalDoc } from '@/components/legal-doc';
import { isLang } from '@/lib/i18n';
import { legalPage } from '@/lib/legal';
import { pageMetadata } from '@/lib/seo';

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  if (!isLang(lang)) return {};
  const page = legalPage('refund', lang);
  return pageMetadata({ lang, path: '/refund-policy', title: page.title, description: page.description });
}

export default async function RefundPolicy({ params }: Props) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  return <LegalDoc lang={lang} path="/refund-policy" page={legalPage('refund', lang)} />;
}
