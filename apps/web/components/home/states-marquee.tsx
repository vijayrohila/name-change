import { Fa } from '@/components/fa';
import type { Dictionary } from '@/lib/dictionaries';
import { pick, type Lang } from '@/lib/i18n';
import { PLACES, type Place } from '@/lib/places';
import { STATE_SHAPES } from '@/lib/state-shapes';

/** One state: its photo cut to the state's outline (from the approved design). */
function StateCard({ place, lang, copy }: { place: Place & { photo: NonNullable<Place['photo']> }; lang: Lang; copy: 'a' | 'b' }) {
  const shape = STATE_SHAPES[place.name.en];
  const clip = `sc-${shape?.id ?? place.code}-${copy}`;
  return (
    <figure className="pc" aria-hidden={copy === 'b' ? true : undefined}>
      <div className="pm">
        {shape ? (
          <svg viewBox={shape.viewBox} aria-hidden="true">
            <defs>
              <clipPath id={clip}>
                <path d={shape.d} />
              </clipPath>
            </defs>
            <path d={shape.d} fill="rgba(46,42,134,.18)" transform={`translate(${shape.shadow[0]} ${shape.shadow[1]})`} />
            <image
              href={`/img/${place.photo.file}`}
              x={shape.box[0]}
              y={shape.box[1]}
              width={shape.box[2]}
              height={shape.box[3]}
              preserveAspectRatio="xMidYMid slice"
              clipPath={`url(#${clip})`}
            />
            <path d={shape.d} fill="none" stroke="#fff" strokeWidth={shape.stroke} strokeLinejoin="round" />
          </svg>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- small static photo, fixed box
          <img src={`/img/${place.photo.file}`} alt="" loading="lazy" width={210} height={210} />
        )}
      </div>
      <figcaption>
        <b>{pick(place.name, lang)}</b>
        <span>{pick(place.photo.caption, lang)}</span>
      </figcaption>
    </figure>
  );
}

/** "Across India": a moving row of state photos, the other states listed, and the photo credits. */
export function StatesMarquee({ t, lang }: { t: Dictionary; lang: Lang }) {
  const withPhoto = PLACES.filter((p): p is Place & { photo: NonNullable<Place['photo']> } => Boolean(p.photo));
  const others = PLACES.filter((p) => !p.photo);
  return (
    <section className="band" id="states" aria-labelledby="st-h">
      <div className="in">
        <div className="head rv">
          <span className="kick">
            <Fa name="map-location-dot" /> {t.stK}
          </span>
          <h2 id="st-h">{t.stH}</h2>
          <p>{t.stP}</p>
        </div>
      </div>
      <div className="mq pcs rv">
        <div className="mqt">
          {withPhoto.map((p) => (
            <StateCard key={p.code} place={p} lang={lang} copy="a" />
          ))}
          {withPhoto.map((p) => (
            <StateCard key={`${p.code}-b`} place={p} lang={lang} copy="b" />
          ))}
        </div>
      </div>
      <div className="in">
        <p className="plus">
          <b>{t.plusL}</b> {others.map((p) => pick(p.name, lang)).join(' · ')}
        </p>
      </div>
    </section>
  );
}
