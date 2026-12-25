import { en, hi, type Dictionary } from './dictionaries';

export const LOCALES = ['en', 'hi'] as const;
export type Lang = (typeof LOCALES)[number];

export const isLang = (v: string): v is Lang => (LOCALES as readonly string[]).includes(v);

export const dictionary = (lang: Lang): Dictionary => (lang === 'hi' ? hi : en);

/** BCP 47 tags for <html lang> and hreflang. */
export const LANG_TAG: Record<Lang, 'en-IN' | 'hi-IN'> = { en: 'en-IN', hi: 'hi-IN' };

/**
 * Public URL of a page in a language. English has no prefix; Hindi lives under /hi.
 * `path` always starts with "/" ("/" for home).
 */
export function href(lang: Lang, path: string): string {
  if (lang === 'en') return path;
  return path === '/' ? '/hi' : `/hi${path}`;
}

/** A text pair from the catalogue ({ en, hi }) in the reader's language. */
export const pick = (t: { en: string; hi: string } | null | undefined, lang: Lang): string => (t ? t[lang] : '');

/** Indian number formatting for money held in paise: ₹3,999 or ₹4,718.82 */
export function rupees(paise: number, lang: Lang = 'en'): string {
  const value = paise / 100;
  return new Intl.NumberFormat(LANG_TAG[lang], {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatDate(iso: string | Date, lang: Lang): string {
  return new Intl.DateTimeFormat(LANG_TAG[lang], { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(iso));
}
