/**
 * "120 / 300" beside a long field. Screen readers are told only near the end, not on every key.
 * `left`: the words after the number, e.g. "characters left".
 */
export function CharCount({ value, max, left = 'characters left' }: { value: string; max: number; left?: string }) {
  const rest = max - value.length;
  const near = rest <= Math.max(10, Math.round(max * 0.1));
  const n = (x: number) => x.toLocaleString('en-IN');
  return (
    <>
      <span className={`char-count${near ? ' near' : ''}`} aria-hidden>
        {n(value.length)} / {n(max)}
      </span>
      <span className="visually-hidden" role="status">
        {near ? `${rest} ${left}` : ''}
      </span>
    </>
  );
}
