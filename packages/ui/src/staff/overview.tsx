'use client';

import Link from 'next/link';

/**
 * Pieces of the panels' overview pages: number tiles, a "needs attention" list and a 30-day bar
 * chart (one measure per chart, never two y-scales; a tooltip on hover and keyboard focus; the
 * same numbers as a table).
 */

export const shortDay = (d: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
export const rupeesShort = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

export function Stat({ label, value, hint, href }: { label: string; value: string; hint?: string; href?: string }) {
  const body = (
    <>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {hint ? <span className="stat-hint">{hint}</span> : null}
    </>
  );
  return href ? (
    <Link className="card stat" href={href}>
      {body}
    </Link>
  ) : (
    <div className="card stat">{body}</div>
  );
}

export function Todo({ n, text, href, urgent }: { n: number; text: string; href: string; urgent?: boolean }) {
  const tone = n === 0 ? 'clear' : urgent ? 'urgent' : 'due';
  return (
    <li className={`todo-${tone}`}>
      <Link href={href}>
        <span className="todo-n">{n}</span>
        <span className="todo-text">{text}</span>
        <span className="todo-state">{n === 0 ? '✓ clear' : urgent ? '! urgent' : 'open →'}</span>
      </Link>
    </li>
  );
}

/**
 * One measure per chart (never two y-scales): thin bars from a zero baseline, a light grid,
 * a tooltip on hover and keyboard focus, and the same numbers as a table.
 */
export function BarChart<D extends { day: string }>({
  title,
  note,
  days,
  value,
  format,
  axis,
  integer,
}: {
  title: string;
  note: string;
  days: D[];
  value: (d: D) => number;
  format: (v: number) => string;
  axis: (v: number) => string;
  integer?: boolean;
}) {
  const values = days.map(value);
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  // a "nice" top for the scale so the grid lines land on round numbers
  const step = niceStep((max - min) / 4 || 1, integer);
  const top = Math.max(step, Math.ceil(max / step) * step);
  const bottom = min < 0 ? Math.floor(min / step) * step : 0;
  const span = top - bottom;
  const y = (v: number) => ((v - bottom) / span) * 100;
  const ticks: number[] = [];
  for (let v = bottom; v <= top + step / 2; v += step) ticks.push(v);
  const total = values.reduce((n, v) => n + v, 0);
  const id = title.toLowerCase().replace(/\W+/g, '-');

  return (
    <section className="card dash-card chart-card" aria-labelledby={`${id}-h`}>
      <div className="chart-head">
        <h2 id={`${id}-h`}>{title}</h2>
        <span className="chart-total">{format(total)}</span>
      </div>
      <p className="small mut">{note}</p>
      {values.every((v) => v === 0) ? (
        <p className="chart-empty">Nothing in the last 30 days yet.</p>
      ) : (
      <div className="chart" role="group" aria-label={`${title}: ${format(total)} in 30 days. Move through the bars for each day.`}>
        <div className="chart-y" aria-hidden>
          {ticks
            .slice()
            .reverse()
            .map((v) => (
              <span key={v} style={{ bottom: `${y(v)}%` }}>
                {axis(v)}
              </span>
            ))}
        </div>
        <div className="chart-plot">
          {ticks.map((v) => (
            <span key={v} className={`chart-grid${v === 0 ? ' zero' : ''}`} style={{ bottom: `${y(v)}%` }} aria-hidden />
          ))}
          <div className="chart-bars">
            {days.map((d, i) => {
              const v = values[i]!;
              const from = y(Math.min(v, 0));
              const height = Math.abs(y(v) - y(0));
              return (
                <span key={d.day} className="chart-slot" tabIndex={0} aria-label={`${shortDay(d.day)}: ${format(v)}`}>
                  <span className={`chart-bar${v < 0 ? ' neg' : ''}`} style={{ bottom: `${from}%`, height: `${Math.max(height, v === 0 ? 0 : 1.5)}%` }} />
                  <span className="chart-tip" role="tooltip">
                    <b>{format(v)}</b>
                    {shortDay(d.day)}
                  </span>
                </span>
              );
            })}
          </div>
        </div>
        <div className="chart-x" aria-hidden>
          <span>{shortDay(days[0]!.day)}</span>
          <span>{shortDay(days[Math.floor(days.length / 2)]!.day)}</span>
          <span>{shortDay(days.at(-1)!.day)}</span>
        </div>
      </div>
      )}
      <details className="chart-table">
        <summary>Show as a table</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">{title.replace(' per day', '')}</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d, i) => (
              <tr key={d.day}>
                <td>{shortDay(d.day)}</td>
                <td>{format(values[i]!)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

/** 1, 2, 5 × 10ⁿ: the step for about four grid lines. */
function niceStep(raw: number, integer?: boolean) {
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  const s = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  return integer ? Math.max(1, Math.round(s)) : s;
}
