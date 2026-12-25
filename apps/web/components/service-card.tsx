import Link from 'next/link';
import type { Dictionary } from '@/lib/dictionaries';
import type { CatalogueItem } from '@/lib/catalogue';
import { href, pick, rupees, type Lang } from '@/lib/i18n';
import { Icon, ServiceTile } from './icons';

export function ServiceCard({ s, lang, t, main = false }: { s: CatalogueItem; lang: Lang; t: Dictionary; main?: boolean }) {
  return (
    <Link className={`svc${main ? ' main' : ''}`} href={href(lang, `/services/${s.id}`)}>
      {main ? <span className="rib">{t.popular}</span> : null}
      <ServiceTile id={s.id} />
      <b>{pick(s.name, lang)}</b>
      <span className="ds">{pick(s.description, lang)}</span>
      {main ? (
        <ul>
          {[t.mainL1, t.mainL2, t.mainL3, t.mainL4].map((x) => (
            <li key={x}>
              <Icon name="check" /> {x}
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
