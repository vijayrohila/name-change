import type { Dictionary } from '@/lib/dictionaries';
import { pick, type Lang } from '@/lib/i18n';
import { commonsUrl, LICENCE_URL, PLACES } from '@/lib/places';

/** Credits for the state photos, the map outlines and the icons (their licences require it). */
export function PhotoCredits({ t, lang }: { t: Dictionary; lang: Lang }) {
  const photos = PLACES.flatMap((p) => (p.photo ? [p.photo] : []));
  return (
    <details className="fcred">
      <summary>{t.credLink}</summary>
      <p>{t.credP}</p>
      <ul>
        {photos.map((ph) => (
          <li key={ph.file}>
            <a href={commonsUrl(ph.source)} rel="noopener nofollow">
              {pick(ph.caption, lang)}
            </a>{' '}
            · {ph.author} ·{' '}
            {LICENCE_URL[ph.licence] ? (
              <a href={LICENCE_URL[ph.licence]} rel="noopener nofollow license">
                {ph.licence}
              </a>
            ) : (
              ph.licence
            )}
          </li>
        ))}
        <li>
          Icons: Font Awesome Free ·{' '}
          <a href="https://fontawesome.com/license/free" rel="noopener nofollow license">
            CC BY 4.0
          </a>
        </li>
      </ul>
    </details>
  );
}
