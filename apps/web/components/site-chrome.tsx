import Link from 'next/link';
import type { Dictionary } from '@/lib/dictionaries';
import { href, type Lang } from '@/lib/i18n';
import { legalPage } from '@/lib/legal';
import { placeCopy } from '@/lib/place-copy';
import { Icon } from './icons';
import { LangSwitch } from './lang-switch';

export function SiteHeader({ lang, t }: { lang: Lang; t: Dictionary }) {
  const to = (p: string) => href(lang, p);
  return (
    <header>
      <div className="in">
        <Link className="logo" href={to('/')} aria-label="NaamSaathi home">
          Naam<span>Saathi</span>
        </Link>
        <nav className="top" aria-label={t.nServices}>
          <Link className="hide" href={to('/services')}>{t.nServices}</Link>
          <Link className="hide" href={`${to('/')}#how`}>{t.nHow}</Link>
          <Link className="hide" href={`${to('/services/gazette')}#plans`}>{t.nPricing}</Link>
          <Link className="hide" href={`${to('/')}#faq`}>{t.nFaq}</Link>
          <LangSwitch lang={lang} label={t.otherLang} aria={t.otherLangAria} />
          <Link href={to('/my-orders')}>
            <Icon name="user" />
            &nbsp;{t.nOrders}
          </Link>
          <Link className="btn sm" href={to('/order/gazette')}>
            {t.nStart}
          </Link>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter({ lang, t, services }: { lang: Lang; t: Dictionary; services: { id: string; name: string; group: string }[] }) {
  const to = (p: string) => href(lang, p);
  return (
    <footer className="band">
      <div className="in">
        <div>
          <Link className="logo" href={to('/')}>
            Naam<span>Saathi</span>
          </Link>
          <p>{t.ftP}</p>
          <p className="small">{t.ftD}</p>
        </div>
        <div>
          <b>{t.g1}</b>
          {services.filter((s) => s.group === 'NAME_CHANGE').map((s) => (
            <Link key={s.id} href={to(`/services/${s.id}`)}>
              {s.name}
            </Link>
          ))}
        </div>
        <div>
          <b>{t.g2}</b>
          {services.filter((s) => s.group !== 'NAME_CHANGE').map((s) => (
            <Link key={s.id} href={to(`/services/${s.id}`)}>
              {s.name}
            </Link>
          ))}
        </div>
        <div>
          <b>NaamSaathi</b>
          <Link href={to('/my-orders')}>{t.nOrders}</Link>
          <Link href={to('/track')}>{lang === 'hi' ? 'केस ट्रैक करें' : 'Track my case'}</Link>
          <Link href={to('/guides')}>{lang === 'hi' ? 'नाम बदलाव गाइड' : 'Name change guides'}</Link>
          <Link href={to('/name-change')}>{placeCopy(lang).hubTitle}</Link>
          <Link href={to('/about')}>{lang === 'hi' ? 'हमारे बारे में' : 'About us'}</Link>
          <Link href={to('/contact')}>{lang === 'hi' ? 'संपर्क करें' : 'Contact us'}</Link>
          <Link href={to('/privacy')}>{t.pnTitle}</Link>
          <Link href={to('/terms')}>{legalPage('terms', lang).title}</Link>
          <Link href={to('/refund-policy')}>{legalPage('refund', lang).title}</Link>
          <span className="small">{t.hours}</span>
        </div>
      </div>
      <div className="fbot">
        <span>© {new Date().getFullYear()} NaamSaathi</span>
      </div>
    </footer>
  );
}
