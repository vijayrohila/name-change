import type { MetadataRoute } from 'next';
import { connection } from 'next/server';
import { SITE_URL } from '@/lib/seo';

/**
 * Everything may be crawled. Private pages (login, order wizard, My orders) carry "noindex" in
 * their own metadata; blocking them here would stop search engines from ever seeing that tag.
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  // built per request: the site address comes from the server's environment, not the build machine
  await connection();
  return {
    rules: [{ userAgent: '*', allow: '/' }],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
