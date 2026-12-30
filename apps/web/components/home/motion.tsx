'use client';

import { useEffect } from 'react';

/**
 * The home page's motion from the approved design:
 * - sections and cards (.rv) rise into view as they are scrolled to;
 * - the numbers in the figures row ([data-n]) count up when they appear;
 * - the phone tracker (.ptrk) steps through the stages every 1.3 s.
 * Content is hidden only after this script runs (html.rv-on), so without JavaScript, and for
 * people who prefer reduced motion, everything is simply shown.
 */
export function HomeMotion() {
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const els = [...document.querySelectorAll<HTMLElement>('.rv')];
    const timers: number[] = [];
    let io: IntersectionObserver | null = null;

    const countUp = (root: Element) => {
      root.querySelectorAll<HTMLElement>('[data-n]').forEach((n) => {
        const end = Number(n.dataset['n']);
        const suffix = n.dataset['s'] ?? '';
        if (reduce || !Number.isFinite(end)) return;
        const t0 = performance.now();
        const tick = (now: number) => {
          const p = Math.min(1, (now - t0) / 1400);
          n.textContent = `${Math.round(end * (1 - Math.pow(1 - p, 3)))}${suffix}`;
          if (p < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    };

    if (!reduce && 'IntersectionObserver' in window) {
      // what is already on screen shows at once; the rest waits for the scroll
      const inView = (el: HTMLElement) => el.getBoundingClientRect().top < window.innerHeight - 40;
      io = new IntersectionObserver(
        (entries) =>
          entries.forEach((e) => {
            if (!e.isIntersecting) return;
            e.target.classList.add('vis');
            countUp(e.target);
            io?.unobserve(e.target);
          }),
        { threshold: 0.12, rootMargin: '0px 0px -40px 0px' },
      );
      els.forEach((el) => (inView(el) ? el.classList.add('vis') : io!.observe(el)));
      document.documentElement.classList.add('rv-on');
      els.filter((el) => el.classList.contains('vis')).forEach(countUp);

      // the phone tracker
      const steps = [...document.querySelectorAll<HTMLElement>('.ptrk li')];
      if (steps.length) {
        let i = 5;
        timers.push(
          window.setInterval(() => {
            if (document.hidden) return;
            i = (i + 1) % (steps.length + 2);
            steps.forEach((li, j) => (li.className = j < i ? 'd' : j === i ? 'c' : ''));
          }, 1300),
        );
      }
    }
    return () => {
      io?.disconnect();
      timers.forEach((t) => window.clearInterval(t));
      document.documentElement.classList.remove('rv-on');
    };
  }, []);
  return null;
}
