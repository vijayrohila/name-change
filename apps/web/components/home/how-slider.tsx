'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The "From order to Gazette" carousel from the approved design: scroll-snap slides, arrows,
 * dots, arrow keys, and an automatic step every 5.5 s that stops while the pointer or the
 * keyboard focus is on it, and never runs for people who prefer reduced motion.
 * The slides themselves are rendered on the server (their text is in the page for search engines).
 */
export function HowSlider({
  slides,
  label,
  prev,
  next,
  goTo,
}: {
  slides: { name: string; body: React.ReactNode }[];
  label: string;
  prev: string;
  next: string;
  goTo: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const paused = useRef(false);

  const go = useCallback((i: number) => {
    const el = track.current;
    if (!el) return;
    const n = el.children.length;
    const to = (i + n) % n;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: to * el.clientWidth, behavior: reduce ? 'auto' : 'smooth' });
  }, []);

  // which slide is in view
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setCurrent(Math.round(el.scrollLeft / Math.max(1, el.clientWidth))));
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);

  // the automatic step
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const id = window.setInterval(() => {
      if (paused.current || document.hidden) return;
      go(current + 1);
    }, 5500);
    return () => window.clearInterval(id);
  }, [current, go]);

  const pause = (on: boolean) => () => {
    paused.current = on;
  };

  return (
    <div
      className="slw rv"
      role="region"
      aria-roledescription="carousel"
      aria-label={label}
      onMouseEnter={pause(true)}
      onMouseLeave={pause(false)}
      onFocus={pause(true)}
      onBlur={pause(false)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          go(current + 1);
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          go(current - 1);
        }
      }}
    >
      <div className="sl" ref={track} tabIndex={0}>
        {slides.map((s, i) => (
          <div key={s.name} className={`slide${i === current ? ' on' : ''}`} role="group" aria-roledescription="slide" aria-label={s.name} aria-hidden={i !== current}>
            {s.body}
          </div>
        ))}
      </div>
      <div className="slnav">
        <button className="ar" type="button" aria-label={prev} onClick={() => go(current - 1)}>
          <svg className="fa" viewBox="0 0 320 512" aria-hidden="true">
            <path d="M9.4 233.4c-12.5 12.5-12.5 32.8 0 45.3l192 192c12.5 12.5 32.8 12.5 45.3 0s12.5-32.8 0-45.3L77.3 256 246.6 86.6c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0l-192 192z" />
          </svg>
        </button>
        <div className="dots">
          {slides.map((s, i) => (
            <span className="dotsw" key={s.name}>
              <button type="button" aria-label={`${goTo} ${i + 1}`} aria-current={i === current} onClick={() => go(i)} />
            </span>
          ))}
        </div>
        <button className="ar" type="button" aria-label={next} onClick={() => go(current + 1)}>
          <svg className="fa" viewBox="0 0 320 512" aria-hidden="true">
            <path d="M310.6 233.4c12.5 12.5 12.5 32.8 0 45.3l-192 192c-12.5 12.5-32.8 12.5-45.3 0s-12.5-32.8 0-45.3L242.7 256 73.4 86.6c-12.5-12.5-12.5-32.8 0-45.3s32.8-12.5 45.3 0l192 192z" />
          </svg>
        </button>
      </div>
    </div>
  );
}
