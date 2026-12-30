import Link from 'next/link';
import type { Dictionary } from '@/lib/dictionaries';
import type { CatalogueItem } from '@/lib/catalogue';
import { href, pick, rupees, type Lang } from '@/lib/i18n';
import { Fa } from './fa';
import { Icon, ServiceTile } from './icons';

/** `reveal`: the card's place in its row, for the home page's rise-into-view delay. */
export function ServiceCard({ s, lang, t, main = false, reveal }: { s: CatalogueItem; lang: Lang; t: Dictionary; main?: boolean; reveal?: number }) {
  return (
    <Link
      className={`svc${main ? ' main' : ''}${reveal !== undefined ? ' rv' : ''}`}
      style={reveal !== undefined ? ({ '--d': `${(reveal % 4) * 0.08}s` } as React.CSSProperties) : undefined}
      href={href(lang, `/services/${s.id}`)}
    >
      {main ? (
        <span className="rib">
          <Fa name="fire" />
          {t.popular}
        </span>
      ) : null}
      <ServiceTile id={s.id} />
      <b>{pick(s.name, lang)}</b>
      <span className="ds">{pick(s.description, lang)}</span>
      {main ? (
        <ul>
          {[t.mainL1, t.mainL2, t.mainL3, t.mainL4].map((x) => (
            <li key={x}>
              <Fa name="circle-check" />
              {x}
            </li>
          ))}
        </ul>
      ) : null}
      <span className="ft">
        <span>
          {t.from} <em>{rupees(s.fromPricePaise, lang)}</em> {t.plusGst}
          {s.unitLabel ? <span className="small"> · {pick(s.unitLabel, lang)}</span> : null}
        </span>
        <span className="go">
          {t.orderNow} <Icon name="arrowRight" />
        </span>
      </span>
    </Link>
  );
}
