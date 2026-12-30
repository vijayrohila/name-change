'use client';

import { usePathname } from 'next/navigation';

/**
 * Link to the same page in the other language. A plain <a> (not next/link): the two languages
 * have separate root layouts (<html lang>), so a full page load is right here.
 */
export function LangSwitch({ lang, label, aria, icon }: { lang: 'en' | 'hi'; label: string; aria: string; icon?: React.ReactNode }) {
  const path = usePathname() ?? '/';
  // the browser path has no /en prefix; Hindi paths start with /hi
  const bare = path === '/hi' ? '/' : path.startsWith('/hi/') ? path.slice(3) : path;
  const target = lang === 'en' ? (bare === '/' ? '/hi' : `/hi${bare}`) : bare;
  return (
    <a className="lang" href={target} hrefLang={lang === 'en' ? 'hi-IN' : 'en-IN'} aria-label={aria} lang={lang === 'en' ? 'hi' : 'en'}>
      {icon}
      {label}
    </a>
  );
}
