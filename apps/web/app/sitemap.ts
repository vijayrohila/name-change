import type { MetadataRoute } from 'next';
import { connection } from 'next/server';
import { listServices } from '@/lib/catalogue';
import { href } from '@/lib/i18n';
import { GUIDES, guidePath } from '@/lib/guides';
import { allPlacePaths } from '@/lib/places';
import { absolute } from '@/lib/seo';

/** Every public page, in both languages, with hreflang alternates (docs/STANDARDS.md 2). */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // built per request (cached catalogue): the site address and services come from the running system
  await connection();
  const services = await listServices().catch(() => []);
  const paths = ['/', '/services', ...services.map((s) => `/services/${s.id}`), ...GUIDES.map(guidePath), '/guides', ...allPlacePaths(), '/about', '/contact', '/track', '/privacy', '/terms', '/refund-policy'];
  const now = new Date();
  return paths.flatMap((path) => {
    const languages = { 'en-IN': absolute(href('en', path)), 'hi-IN': absolute(href('hi', path)) };
    return (['en', 'hi'] as const).map((lang) => ({
      url: absolute(href(lang, path)),
      lastModified: now,
      changeFrequency: path === '/' ? ('weekly' as const) : ('monthly' as const),
      priority: path === '/' ? 1 : path.startsWith('/services/') ? 0.8 : path.startsWith('/name-change') || path.startsWith('/guides') ? 0.7 : 0.4,
      alternates: { languages },
    }));
  });
}
