import Link from 'next/link';
import type { PlanInfo } from '@/lib/catalogue';
import type { Dictionary } from '@/lib/dictionaries';
import { pick, rupees, type Lang } from '@/lib/i18n';
import { Icon } from './icons';

/** The plan cards (price, what is included, timeline, order button) used on several pages. */
export function PlanCards({ plans, lang, t, orderHref, reveal = false }: { plans: PlanInfo[]; lang: Lang; t: Dictionary; orderHref: (planCode: string) => string; reveal?: boolean }) {
  return (
    <div className="plans">
      {plans.map((p, i) => (
        <div key={p.code} className={`plan${i === 1 ? ' best' : ''}${reveal ? ' rv' : ''}`} style={reveal ? ({ '--d': `${i * 0.1}s` } as React.CSSProperties) : undefined}>
          <h3>{pick(p.name, lang)}</h3>
          <div className="price">{rupees(p.pricePaise, lang)}</div>
          <span className="mut small">{t.plusGst}</span>
          <ul>
            {p.features.map((f) => (
              <li key={f.label.en} className={f.included ? undefined : 'no'}>
                {pick(f.label, lang)}
                <span className="visually-hidden"> ({f.included ? t.included : t.notIncluded})</span>
              </li>
            ))}
          </ul>
          <div className="tm">
            <Icon name="clock" /> {pick(p.timeline, lang)}
          </div>
          <Link className={`btn${i === 1 ? ' white' : ''}`} href={orderHref(p.code)}>
            {t.orderNow}
          </Link>
        </div>
      ))}
    </div>
  );
}
