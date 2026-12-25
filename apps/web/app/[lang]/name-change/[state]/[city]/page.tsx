import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { gazetteFrom, PlacePage } from '@/components/place-page';
import { getService } from '@/lib/catalogue';
import { isLang, pick, rupees } from '@/lib/i18n';
import { placeCopy } from '@/lib/place-copy';
import { cityPath, findCity } from '@/lib/places';
import { pageMetadata } from '@/lib/seo';

type Props = { params: Promise<{ lang: string; state: string; city: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, state, city } = await params;
  const found = findCity(state, city);
  if (!isLang(lang) || !found) return {};
  const pc = placeCopy(lang);
  const cityName = pick(found.city.name, lang);
  const gazette = await getService('gazette').catch(() => null);
  return pageMetadata({
    lang,
    path: cityPath(found.place, found.city),
    title: pc.title(cityName),
    description: pc.description(`${cityName}, ${pick(found.place.name, lang)}`, rupees(gazetteFrom(gazette), lang)),
  });
}

export default async function CityPage({ params }: Props) {
  const { lang, state, city } = await params;
  const found = findCity(state, city);
  if (!isLang(lang) || !found) notFound();
  const gazette = await getService('gazette');
  return <PlacePage lang={lang} place={found.place} city={found.city} gazette={gazette} />;
}
