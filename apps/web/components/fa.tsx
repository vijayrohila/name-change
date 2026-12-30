import { FA, type FaName } from '@/lib/fa';

/** A Font Awesome Free icon as inline SVG (sized by font-size, coloured by currentColor). */
export function Fa({ name, className }: { name: FaName; className?: string }) {
  const [w, h, d] = FA[name];
  return (
    <svg className={`fa fa-${name}${className ? ` ${className}` : ''}`} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );
}

/** The rounded gradient square behind an icon (services, steps, numbers). */
export function Tile({ icon, g, className }: { icon: FaName; g: readonly [string, string]; className?: string }) {
  return (
    <span className={`tile${className ? ` ${className}` : ''}`} style={{ '--g1': g[0], '--g2': g[1] } as React.CSSProperties}>
      <Fa name={icon} />
    </span>
  );
}
