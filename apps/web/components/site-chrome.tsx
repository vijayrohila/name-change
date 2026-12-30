import Link from 'next/link';
import type { Dictionary } from '@/lib/dictionaries';
import { href, type Lang } from '@/lib/i18n';
import { legalPage } from '@/lib/legal';
import { placeCopy } from '@/lib/place-copy';
import { contactDetails } from '@/lib/site-pages';
import { Fa } from './fa';
import { PhotoCredits } from './photo-credits';
import { LangSwitch } from './lang-switch';

/** The logo mark from the approved design: an N with a tick, on the brand gradient. */
function LogoMark({ id }: { id: string }) {
  return (
    <svg className="mark" width="38" height="38" viewBox="0 0 38 38" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff6a47" />
          <stop offset="1" stopColor="#e2401f" />
        </linearGradient>
      </defs>
      <rect width="38" height="38" rx="11" fill={`url(#${id})`} />
      <path d="M10 27V11h3.2l8.6 10.6V11H25v16h-3.2L13.2 16.4V27z" fill="#fff" />
      <circle cx="30" cy="9" r="5" fill="#fff" />
      <path d="M27.6 9l1.6 1.6 3-3" stroke="#2e2a86" strokeWidth="1.8" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** Social profiles, shown only when their addresses are set in the environment (no guessed links). */
const SOCIAL = [
  ['SOCIAL_FACEBOOK', 'facebook-f', 'Facebook'],
  ['SOCIAL_INSTAGRAM', 'instagram', 'Instagram'],
  ['SOCIAL_YOUTUBE', 'youtube', 'YouTube'],
  ['SOCIAL_LINKEDIN', 'linkedin-in', 'LinkedIn'],
] as const;
const socialLinks = () =>
  SOCIAL.flatMap(([env, icon, name]) => {
    const url = process.env[env]?.trim();
    return url && /^https:\/\/[^\s"<>]+$/.test(url) ? [{ url, icon, name }] : [];
  });

export function SiteHeader({ lang, t }: { lang: Lang; t: Dictionary }) {
  const to = (p: string) => href(lang, p);
  return (
    <header id="top">
      <div className="in">
        <Link className="logo" href={to('/')} aria-label="NaamSaathi home">
          <LogoMark id="lg-h" />
          Naam<span>Saathi</span>
        </Link>
        <nav className="top" aria-label={t.nServices}>
          <Link className="hide" href={to('/services')}>{t.nServices}</Link>
          <Link className="hide" href={`${to('/')}#how`}>{t.nHow}</Link>
          <Link className="hide" href={`${to('/')}#pricing`}>{t.nPricing}</Link>
          <Link className="hide" href={`${to('/')}#faq`}>{t.nFaq}</Link>
          <Link href={to('/my-orders')}>
            <Fa name="user" />
            &nbsp;{t.nOrders}
          </Link>
          <Link className="hide" href={to('/team')}>
            <Fa name="lock" />
            &nbsp;{t.teamLogin}
          </Link>
          <LangSwitch lang={lang} label={t.otherLang} aria={t.otherLangAria} icon={<Fa name="language" />} />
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
  const socials = socialLinks();
  const c = contactDetails();
  const hi = lang === 'hi';
  return (
    <footer className="band site-foot">
      {/* the soft wave the footer rises from */}
      <svg className="fwave" viewBox="0 0 1440 90" preserveAspectRatio="none" aria-hidden="true">
        <path className="fwave-back" d="M0 52C220 16 420 8 640 30s420 42 620 18c80-9 140-22 180-30V90H0z" />
        <path className="fwave-front" d="M0 70c260-26 520-30 760-10s460 28 680-4V90H0z" />
      </svg>
      <div className="in">
        <div className="fbrand">
          <Link className="logo flogo" href={to('/')}>
            <LogoMark id="lg-f" />
            Naam<span>Saathi</span>
          </Link>
          <p>{t.ftP}</p>
          <p className="ftag">{t.tag}</p>
          {socials.length ? (
            <div className="soc">
              {socials.map((x) => (
                <a key={x.name} href={x.url} rel="noopener me" aria-label={x.name}>
                  <Fa name={x.icon} />
                </a>
              ))}
            </div>
          ) : null}
        </div>
        <nav aria-label={t.g1}>
          <b>{t.g1}</b>
          {services.filter((s) => s.group === 'NAME_CHANGE').map((s) => (
            <Link key={s.id} href={to(`/services/${s.id}`)}>
              {s.name}
            </Link>
          ))}
        </nav>
        <nav aria-label={t.g2}>
          <b>{t.g2}</b>
          {services.filter((s) => s.group !== 'NAME_CHANGE').map((s) => (
            <Link key={s.id} href={to(`/services/${s.id}`)}>
              {s.name}
            </Link>
          ))}
          <Link href={to('/my-orders')}>{t.nOrders}</Link>
          <Link href={to('/track')}>{hi ? 'केस ट्रैक करें' : 'Track my case'}</Link>
        </nav>
        <div className="fcon">
          <b>{hi ? 'संपर्क' : 'Contact'}</b>
          <ul>
            {c.phone ? (
              <li>
                <Fa name="mobile-screen-button" />
                <a href={`tel:${c.phone}`}>
                  {c.phone.slice(0, 3)} {c.phone.slice(3, 8)} {c.phone.slice(8)}
                </a>
              </li>
            ) : null}
            {c.whatsapp ? (
              <li>
                <Fa name="whatsapp" />
                <a href={`https://wa.me/${c.whatsapp}`} rel="noopener">
                  WhatsApp +{c.whatsapp.slice(0, 2)} {c.whatsapp.slice(2, 7)} {c.whatsapp.slice(7)}
                </a>
              </li>
            ) : null}
            {c.email ? (
              <li>
                <Fa name="envelope" />
                <a href={`mailto:${c.email}`}>{c.email}</a>
              </li>
            ) : null}
            {c.address ? (
              <li>
                <Fa name="location-crosshairs" />
                <span>{c.address}</span>
              </li>
            ) : null}
            <li>
              <Fa name="clock" />
              <span>{t.hours}</span>
            </li>
          </ul>
        </div>
      </div>
      <div className="fnote">
        <span className="fnote-ico" aria-hidden="true">
          <Fa name="scale-balanced" />
        </span>
        <p>{t.ftD}</p>
      </div>
      <div className="fbot">
        <span>© {new Date().getFullYear()} NaamSaathi</span>
        <span className="flinks">
          <Link href={to('/guides')}>{hi ? 'नाम बदलाव गाइड' : 'Guides'}</Link>
          <Link href={to('/name-change')}>{placeCopy(lang).hubTitle}</Link>
          <Link href={to('/about')}>{hi ? 'हमारे बारे में' : 'About us'}</Link>
          <Link href={to('/contact')}>{hi ? 'संपर्क करें' : 'Contact us'}</Link>
          <Link href={to('/privacy')}>{t.pnTitle}</Link>
          <Link href={to('/terms')}>{legalPage('terms', lang).title}</Link>
          <Link href={to('/refund-policy')}>{legalPage('refund', lang).title}</Link>
          <Link href={to('/team')}>
            <Fa name="lock" /> {t.teamLogin}
          </Link>
        </span>
        <a className="ftop" href="#top">
          <Fa name="arrow-right" className="up" /> {hi ? 'ऊपर जाएं' : 'Back to top'}
        </a>
        <PhotoCredits t={t} lang={lang} />
      </div>
    </footer>
  );
}
