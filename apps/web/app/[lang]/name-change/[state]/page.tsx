import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { gazetteFrom, PlacePage } from '@/components/place-page';
import { getService } from '@/lib/catalogue';
import { isLang, pick, rupees } from '@/lib/i18n';
import { placeCopy } from '@/lib/place-copy';
import { findPlace, placePath } from '@/lib/places';
import { pageMetadata } from '@/lib/seo';

type Props = { params: Promise<{ lang: string; state: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, state } = await params;
  const place = findPlace(state);
  if (!isLang(lang) || !place) return {};
  const pc = placeCopy(lang);
  const name = pick(place.name, lang);
  const gazette = await getService('gazette').catch(() => null);
  return pageMetadata({ lang, path: placePath(place), title: pc.title(name), description: pc.description(name, rupees(gazetteFrom(gazette), lang)) });
}

export default async function StatePage({ params }: Props) {
  const { lang, state } = await params;
  const place = findPlace(state);
  if (!isLang(lang) || !place) notFound();
  const gazette = await getService('gazette');
  return <PlacePage lang={lang} place={place} gazette={gazette} />;
}
