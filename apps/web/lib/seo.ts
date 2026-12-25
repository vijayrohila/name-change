import type { Metadata } from 'next';
import { href, LANG_TAG, type Lang } from './i18n';

/** The public site address (canonical URLs, sitemap, JSON-LD). */
export const SITE_URL = (process.env['WEB_URL'] ?? 'http://localhost:3000').replace(/\/$/, '');
export const SITE_NAME = 'NaamSaathi';

export const absolute = (path: string) => `${SITE_URL}${path === '/' ? '' : path}` || SITE_URL;

/**
 * Metadata every page needs (docs/STANDARDS.md 2): a unique title and description, one canonical
 * URL, hreflang alternates for en-IN / hi-IN / x-default, Open Graph, and noindex for private pages.
 */
export function pageMetadata(o: { lang: Lang; path: string; title: string; description: string; noindex?: boolean }): Metadata {
  const url = absolute(href(o.lang, o.path));
  return {
    title: o.title,
    description: o.description,
    alternates: {
      canonical: url,
      languages: {
        [LANG_TAG.en]: absolute(href('en', o.path)),
        [LANG_TAG.hi]: absolute(href('hi', o.path)),
        'x-default': absolute(href('en', o.path)),
      },
    },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title: o.title,
      description: o.description,
      url,
      locale: LANG_TAG[o.lang].replace('-', '_'),
    },
    robots: o.noindex ? { index: false, follow: false, nocache: true } : { index: true, follow: true },
  };
}

/** Organization data, repeated on every page's JSON-LD graph. */
export const organization = () => ({
  '@type': 'Organization',
  '@id': `${SITE_URL}/#org`,
  name: SITE_NAME,
  url: SITE_URL,
  areaServed: { '@type': 'Country', name: 'India' },
});

export function breadcrumbs(items: { name: string; path: string }[], lang: Lang) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: absolute(href(lang, it.path)) })),
  };
}
