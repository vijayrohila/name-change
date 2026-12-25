import { headers } from 'next/headers';
import { organization } from '@/lib/seo';

/**
 * Structured data for search engines (docs/STANDARDS.md 2). One @graph per page with the
 * organisation plus the page's own items. "<" is escaped so the JSON can never close the tag.
 */
export async function JsonLd({ items }: { items: object[] }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': [organization(), ...items] }).replace(/</g, '\\u003c');
  return <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: json }} />;
}
