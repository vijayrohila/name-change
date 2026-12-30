'use client';

import { CharCount } from '../char-count';
import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { PasswordInput } from './widgets';

/**
 * Forms for the staff panels: one look for every field, and validation in the browser with the
 * same Zod schemas the API uses (packages/shared), so the browser and the server never disagree.
 *
 * - A field is checked when it is left (blur) and again on every change once it has shown an error.
 * - On submit every field is checked; the first wrong one gets the focus.
 * - The message sits under its field (aria-invalid + aria-describedby), in plain words.
 */

// ───────────── plain-language messages for Zod's issue codes ─────────────

function plain(issue: z.core.$ZodRawIssue): string | undefined {
  const i = issue as z.core.$ZodRawIssue & { minimum?: number | bigint; maximum?: number | bigint; origin?: string; format?: string; expected?: string; input?: unknown };
  switch (i.code) {
    case 'invalid_type':
      return i.input === undefined || i.input === '' ? 'This is required' : 'Not a valid value';
    case 'too_small':
      if (i.origin === 'string') return Number(i.minimum) <= 1 ? 'This is required' : `At least ${i.minimum} characters`;
      if (i.origin === 'number') return `At least ${i.minimum}`;
      if (i.origin === 'array') return `Choose at least ${i.minimum}`;
      return undefined;
    case 'too_big':
      if (i.origin === 'string') return `At most ${i.maximum} characters`;
      if (i.origin === 'number') return `At most ${i.maximum}`;
      return undefined;
    case 'invalid_format':
      if (i.format === 'email') return 'Enter a valid email address';
      if (i.format === 'uuid') return 'Not a valid choice';
      if (i.format === 'date' || i.format === 'datetime') return 'Enter a valid date';
      return 'Not in the right format';
    case 'invalid_value':
      return 'Choose one of the options';
    default:
      return undefined;
  }
}

/** Use our wording unless the schema gave its own message. */
export function formMessage(issue: z.core.$ZodIssue): string {
  const own = issue.message;
  const generic = /^(Invalid|Too (small|big)|Expected)/.test(own);
  return generic ? (plain(issue as unknown as z.core.$ZodRawIssue) ?? own) : own;
}

// ───────────── the form state ─────────────

type Values = Record<string, unknown>;
export type FormErrors<V> = Partial<Record<keyof V & string, string>> & { _form?: string };

export interface Form<V extends Values> {
  id: string;
  values: V;
  errors: FormErrors<V>;
  busy: boolean;
  set: <K extends keyof V & string>(name: K, value: V[K]) => void;
  blur: (name: keyof V & string) => void;
  error: (name: keyof V & string) => string | undefined;
  fieldId: (name: keyof V & string) => string;
  /** an error the server gave (field name from the API, or the whole form) */
  setError: (name: (keyof V & string) | '_form', message: string) => void;
  reset: (values?: V) => void;
  /** checks everything; when valid, runs `action` with the parsed data */
  submit: (action: (data: V) => Promise<void> | void) => (e?: React.FormEvent) => Promise<void>;
}

export function useForm<V extends Values>(schema: z.ZodType<V> | z.ZodType<unknown>, initial: V): Form<V> {
  const id = useId().replace(/:/g, '');
  const [values, setValues] = useState<V>(initial);
  const [errors, setErrors] = useState<FormErrors<V>>({});
  const [busy, setBusy] = useState(false);
  const touched = useRef(new Set<string>());
  const fieldId = useCallback((name: string) => `${id}-${name}`, [id]);

  const check = useCallback(
    (v: V): FormErrors<V> => {
      const r = schema.safeParse(v);
      if (r.success) return {};
      const out: Record<string, string> = {};
      for (const issue of r.error.issues) {
        const key = String(issue.path[0] ?? '_form');
        out[key] ??= formMessage(issue);
      }
      return out as FormErrors<V>;
    },
    [schema],
  );

  const showFor = useCallback(
    (v: V, names: Iterable<string>) => {
      const all = check(v);
      setErrors((prev) => {
        const next: Record<string, string | undefined> = { ...prev, _form: undefined };
        for (const n of names) next[n] = all[n as keyof V & string];
        return next as FormErrors<V>;
      });
    },
    [check],
  );

  return useMemo<Form<V>>(
    () => ({
      id,
      values,
      errors,
      busy,
      fieldId,
      set: (name, value) => {
        const next = { ...values, [name]: value } as V;
        setValues(next);
        // after a field has been left once, it is re-checked as the person types
        if (touched.current.has(name)) showFor(next, touched.current);
      },
      blur: (name) => {
        touched.current.add(name);
        showFor(values, touched.current);
      },
      error: (name) => errors[name],
      setError: (name, message) => setErrors((prev) => ({ ...prev, [name]: message })),
      reset: (v) => {
        touched.current.clear();
        setErrors({});
        setValues(v ?? initial);
      },
      submit: (action) => async (e) => {
        e?.preventDefault();
        const all = check(values);
        for (const k of Object.keys(values)) touched.current.add(k);
        setErrors(all);
        const first = Object.keys(values).find((k) => all[k as keyof V & string]);
        if (first || all._form) {
          if (first) document.getElementById(fieldId(first))?.focus();
          return;
        }
        setBusy(true);
        try {
          await action(values);
        } finally {
          setBusy(false);
        }
      },
    }),
    [id, values, errors, busy, fieldId, showFor, check, initial],
  );
}

// ───────────── fields ─────────────

interface Base<V extends Values> {
  form: Form<V>;
  name: keyof V & string;
  label: React.ReactNode;
  hint?: React.ReactNode;
  /** visually hidden label (inside table rows); the label text is still read out */
  hideLabel?: boolean;
  className?: string;
}

function Shell<V extends Values>({ form, name, label, hint, hideLabel, className, children }: Base<V> & { children: React.ReactNode }) {
  const id = form.fieldId(name);
  const err = form.error(name);
  return (
    <div className={`field${err ? ' has-err' : ''}${className ? ` ${className}` : ''}`}>
      <label htmlFor={id} className={hideLabel ? 'visually-hidden' : undefined}>
        {label}
      </label>
      {children}
      {hint && !err ? (
        <span className="hint" id={`${id}-hint`}>
          {hint}
        </span>
      ) : null}
      {err ? (
        <span className="field-error" id={`${id}-err`} role="alert">
          {err}
        </span>
      ) : null}
    </div>
  );
}

const aria = <V extends Values>(form: Form<V>, name: keyof V & string, hint?: unknown) => {
  const id = form.fieldId(name);
  const err = form.error(name);
  return {
    id,
    'aria-invalid': err ? true : undefined,
    'aria-describedby': err ? `${id}-err` : hint ? `${id}-hint` : undefined,
  } as const;
};

export function TextField<V extends Values>(
  p: Base<V> & {
    type?: 'text' | 'email' | 'number' | 'date' | 'month' | 'datetime-local' | 'tel' | 'search';
    autoComplete?: string;
    inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
    maxLength?: number;
    min?: string | number;
    max?: string | number;
    placeholder?: string;
    lang?: string;
    disabled?: boolean;
  },
) {
  const { form, name, type = 'text' } = p;
  const v = form.values[name];
  return (
    <Shell {...p}>
      <input
        {...aria(form, name, p.hint)}
        type={type}
        name={name}
        value={v === undefined || v === null ? '' : String(v)}
        onChange={(e) => form.set(name, (type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value) as V[typeof name])}
        onBlur={() => form.blur(name)}
        autoComplete={p.autoComplete}
        inputMode={p.inputMode}
        maxLength={p.maxLength ?? (p.type === 'email' ? 254 : p.inputMode === 'decimal' || p.inputMode === 'numeric' ? 12 : 200)}
        min={p.min}
        max={p.max}
        placeholder={p.placeholder}
        lang={p.lang}
        disabled={p.disabled}
      />
      {/* long one-line answers, e.g. the reason to reject a document */}
      {(p.maxLength ?? 0) >= 200 ? <CharCount value={String(v ?? '')} max={p.maxLength!} /> : null}
    </Shell>
  );
}

export function TextAreaField<V extends Values>(p: Base<V> & { rows?: number; maxLength?: number; placeholder?: string; lang?: string }) {
  const { form, name } = p;
  return (
    <Shell {...p}>
      <textarea
        {...aria(form, name, p.hint)}
        name={name}
        rows={p.rows ?? 4}
        maxLength={p.maxLength ?? 2000}
        placeholder={p.placeholder}
        lang={p.lang}
        value={String(form.values[name] ?? '')}
        onChange={(e) => form.set(name, e.target.value as V[typeof name])}
        onBlur={() => form.blur(name)}
      />
      <CharCount value={String(form.values[name] ?? '')} max={p.maxLength ?? 2000} />
    </Shell>
  );
}

export function SelectField<V extends Values>(p: Base<V> & { options: readonly (readonly [string, string])[]; placeholder?: string; asNumber?: boolean }) {
  const { form, name } = p;
  return (
    <Shell {...p}>
      <select
        {...aria(form, name, p.hint)}
        name={name}
        value={String(form.values[name] ?? '')}
        onChange={(e) => form.set(name, (p.asNumber ? Number(e.target.value) : e.target.value) as V[typeof name])}
        onBlur={() => form.blur(name)}
      >
        {p.placeholder !== undefined ? <option value="">{p.placeholder}</option> : null}
        {p.options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </Shell>
  );
}

export function CheckField<V extends Values>(p: Omit<Base<V>, 'hideLabel'>) {
  const { form, name } = p;
  const a = aria(form, name, p.hint);
  return (
    <div className={`field check${form.error(name) ? ' has-err' : ''}`}>
      <label className="chk" htmlFor={a.id}>
        <input {...a} type="checkbox" checked={Boolean(form.values[name])} onChange={(e) => form.set(name, e.target.checked as V[typeof name])} onBlur={() => form.blur(name)} />
        <span>{p.label}</span>
      </label>
      {form.error(name) ? (
        <span className="field-error" id={`${a.id}-err`} role="alert">
          {form.error(name)}
        </span>
      ) : null}
    </div>
  );
}

export function PasswordField<V extends Values>(p: Base<V> & { autoComplete: 'current-password' | 'new-password' }) {
  const { form, name } = p;
  const a = aria(form, name, p.hint);
  return (
    <Shell {...p}>
      <PasswordInput
        id={a.id}
        autoComplete={p.autoComplete}
        value={String(form.values[name] ?? '')}
        onChange={(v) => form.set(name, v as V[typeof name])}
        onBlur={() => form.blur(name)}
        invalid={a['aria-invalid']}
        describedBy={a['aria-describedby']}
      />
    </Shell>
  );
}

/** The message for the whole form (a server answer that is not about one field). */
export function FormError<V extends Values>({ form }: { form: Form<V> }) {
  return form.errors._form ? (
    <p className="alert bad" role="alert">
      {form.errors._form}
    </p>
  ) : null;
}

/** Submit button that shows the work in progress. */
export function SubmitButton({ busy, children, className = 'btn' }: { busy: boolean; children: React.ReactNode; className?: string }) {
  return (
    <button type="submit" className={className} disabled={busy} aria-busy={busy}>
      {busy ? <span className="spinner" aria-hidden /> : null}
      {children}
    </button>
  );
}

/** Parses "3,999.50" rupees into paise; NaN when it is not a sensible amount. */
export const rupeesToPaise = (v: string) => (/^\d{1,8}(\.\d{1,2})?$/.test(v.replace(/,/g, '').trim()) ? Math.round(Number(v.replace(/,/g, '')) * 100) : NaN);

/** A rupee amount typed as text: "3,999" or "3999.50". */
export const rupeeText = (opts: { min?: number; max?: number } = {}) =>
  z
    .string()
    .trim()
    .min(1, 'This is required')
    .refine((v) => !Number.isNaN(rupeesToPaise(v)), 'Enter an amount like 3999 or 3999.50')
    .refine((v) => opts.min === undefined || rupeesToPaise(v) >= opts.min, `At least ₹${((opts.min ?? 0) / 100).toLocaleString('en-IN')}`)
    .refine((v) => opts.max === undefined || rupeesToPaise(v) <= opts.max, `At most ₹${((opts.max ?? 0) / 100).toLocaleString('en-IN')}`);

// ───────────── filter bars (no validation, same look) ─────────────

/** A labelled select for list filters. */
export function FilterSelect({ id, label, value, onChange, options }: { id: string; label: string; value: string; onChange: (v: string) => void; options: readonly (readonly [string, string])[] }) {
  return (
    <div className="field filter-select">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Status tabs above a list (one is chosen), with an optional count on each. */
export function FilterTabs({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: readonly (readonly [string, string, number?])[] }) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {options.map(([v, t, n]) => (
        <button key={v} type="button" className="tab" aria-pressed={value === v} onClick={() => onChange(v)}>
          {t}
          {n !== undefined ? <span className="count">{n}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** An on/off switch (role="switch"); the label names what it switches. */
export function Toggle({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="toggle" disabled={disabled} onClick={() => onChange(!checked)}>
      <span className="toggle-knob" aria-hidden />
    </button>
  );
}

/** A checkbox for list filters, lined up with the selects. */
export function FilterCheck({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="field filter-check">
      <label className="chk" htmlFor={id}>
        <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span>{label}</span>
      </label>
    </div>
  );
}

/** Several checkboxes for one value (an array), with the message under the group. */
export function CheckGroupField<V extends Values>({ form, name, label, options, hint }: Omit<Base<V>, 'hideLabel'> & { options: readonly (readonly [string, string])[] }) {
  const id = form.fieldId(name);
  const err = form.error(name);
  const value = (form.values[name] as unknown as string[] | undefined) ?? [];
  return (
    <fieldset className={`field check-group${err ? ' has-err' : ''}`} aria-describedby={err ? `${id}-err` : hint ? `${id}-hint` : undefined} aria-invalid={err ? true : undefined}>
      <legend>{label}</legend>
      <div className="check-row">
        {options.map(([v, t], i) => (
          <label key={v} className="chk">
            <input
              id={i === 0 ? id : undefined}
              type="checkbox"
              checked={value.includes(v)}
              onChange={(e) => form.set(name, (e.target.checked ? [...value, v] : value.filter((x) => x !== v)) as V[typeof name])}
              onBlur={() => form.blur(name)}
            />
            <span>{t}</span>
          </label>
        ))}
      </div>
      {hint && !err ? (
        <span className="hint" id={`${id}-hint`}>
          {hint}
        </span>
      ) : null}
      {err ? (
        <span className="field-error" id={`${id}-err`} role="alert">
          {err}
        </span>
      ) : null}
    </fieldset>
  );
}

// ───────────── search inside a data table ─────────────

const norm = (v: string) => v.normalize('NFKC').toLocaleLowerCase('en-IN').replace(/\s+/g, ' ').trim();

/**
 * Filters the rows a table has loaded: every word typed must appear in the row's text
 * (case-insensitive; Hindi works too). `text` says what a row can be found by.
 */
export function useTableSearch<T>(rows: readonly T[] | null | undefined, text: (row: T) => (string | number | null | undefined)[]) {
  const [query, setQuery] = useState('');
  const words = useMemo(() => norm(query).split(' ').filter(Boolean), [query]);
  const shown = useMemo(() => {
    const all = rows ?? [];
    if (!words.length) return all;
    return all.filter((r) => {
      const hay = norm(text(r).filter((x) => x !== null && x !== undefined).join(' '));
      return words.every((w) => hay.includes(w));
    });
    // `text` is a fresh function each render; the rows and the words decide the result
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, words]);
  return { query, setQuery, shown, total: rows?.length ?? 0, searching: words.length > 0 };
}

/** The search box of a data table: icon, clear button, Esc clears, and how many rows match (inside the box). */
export function TableSearch({
  id,
  label,
  placeholder,
  value,
  onChange,
  shown,
  total,
  onSubmit,
  note,
}: {
  id: string;
  /** read out by screen readers; the box itself shows the placeholder */
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  /** rows that match (left out when the search runs on the server) */
  shown?: number;
  total?: number;
  /** server search: called on Enter instead of filtering as you type */
  onSubmit?: (v: string) => void;
  /** e.g. "latest 50": shown in the box while it is empty */
  note?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const counting = Boolean(value.trim()) && shown !== undefined && total !== undefined;
  const status = counting ? `${shown} of ${total}` : !value && note ? note : '';
  return (
    <form
      role="search"
      className={`table-search${value ? ' has-value' : ''}${status ? ' has-status' : ''}`}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.(value.trim());
      }}
    >
      <label htmlFor={id} className="visually-hidden">
        {label}
      </label>
      <svg className="table-search-ico" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-3.5-3.5" />
      </svg>
      <input
        ref={ref}
        id={id}
        type="search"
        value={value}
        maxLength={254}
        placeholder={placeholder}
        autoComplete="off"
        aria-describedby={status ? `${id}-count` : undefined}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            onChange('');
            onSubmit?.('');
          }
        }}
      />
      <span className="table-search-count" id={`${id}-count`} aria-live="polite">
        {status ? (counting ? `${status} match` : status) : ''}
      </span>
      {value ? (
        <button
          type="button"
          className="table-search-clear"
          aria-label="Clear search"
          onClick={() => {
            onChange('');
            onSubmit?.('');
            ref.current?.focus();
          }}
        >
          ×
        </button>
      ) : null}
    </form>
  );
}

/**
 * A data table that never squeezes: fixed column widths on wide screens (a number of px for
 * narrow columns such as dates, amounts, switches and buttons; `null` columns share the rest),
 * so tabs, searches and empty results never move the columns. Narrower than `minWidth`, the table
 * scrolls sideways inside its card; on phones (≤600px) rows become cards (table.stack).
 */
export function Cols({ widths }: { widths: readonly (number | null)[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={w === null ? undefined : { width: `${w}px` }} />
      ))}
    </colgroup>
  );
}

export function TableScroll({ minWidth, children }: { minWidth: number; children: React.ReactNode }) {
  return (
    <div className="table-scroll" style={{ '--table-min': `${minWidth}px` } as React.CSSProperties}>
      {children}
    </div>
  );
}
