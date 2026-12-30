'use client';

import { type ConfirmOptions, useConfirm } from './confirm';
import { useState } from 'react';

export const rupees = (paise: number | null | undefined) =>
  paise === null || paise === undefined ? '–' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(paise / 100);

export const when = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(iso)) : '–';

export const day = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(iso)) : '–');

const TONE: Record<string, string> = {
  VERIFIED: 'ok', APPROVED: 'ok', COMPLETED: 'ok', CAPTURED: 'ok', PAID: 'ok', CLOSED: 'ok', ACTIVE: 'ok', PROCESSED: 'ok', OK: 'ok', REPAIRED: 'ok',
  REJECTED: 'bad', CANCELLED: 'bad', FAILED: 'bad', DECLINED: 'bad', INACTIVE: 'bad', REFUNDED: 'bad', ISSUES: 'bad', NOT_REPAIRED: 'bad',
  RECEIVED: 'ok', ON_THE_WAY: 'warn',
  UNDER_REVIEW: 'warn', ON_HOLD: 'warn', SUBMITTED: 'warn', PENDING: 'warn', OPEN: 'warn', RUNNING: 'warn', SKIPPED: '', IN_PROGRESS: 'cor', PAYMENT_PENDING: 'cor', NEW: 'cor', AWAITING_APPROVAL: 'cor',
};
export const Pill = ({ v }: { v: string }) => <span className={`pill ${TONE[v] ?? ''}`}>{v.replace(/_/g, ' ').toLowerCase()}</span>;

/** A button that runs an API action and shows its result; optional second click to confirm. */
/**
 * A button that runs one action and shows its error beside it. With `confirm`, the confirmation
 * popup asks first (see staff/confirm.tsx).
 */
export function ActionButton({
  label,
  run,
  confirm,
  className = 'btn sm',
  disabled,
}: {
  label: string;
  run: () => Promise<{ ok: boolean; message?: string }>;
  confirm?: ConfirmOptions | string;
  className?: string;
  disabled?: boolean;
}) {
  const ask = useConfirm();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  return (
    <span className="action">
      <button
        type="button"
        className={className}
        disabled={busy || disabled}
        aria-busy={busy}
        onClick={async () => {
          if (confirm && !(await ask(confirm))) return;
          setBusy(true);
          const r = await run();
          setBusy(false);
          setMsg(r.ok ? '' : (r.message ?? 'Failed'));
        }}
      >
        {label}
      </button>
      {msg ? (
        <span className="err small" role="alert">
          {msg}
        </span>
      ) : null}
    </span>
  );
}

export function Section({ title, children, actions }: { title: string; children: React.ReactNode; actions?: React.ReactNode }) {
  const id = `s-${title.toLowerCase().replace(/[^a-z]+/g, '-')}`;
  return (
    <section className="card panel" aria-labelledby={id}>
      <div className="panel-h">
        <h2 id={id}>{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** An email that, when it must wrap, wraps after the "@" (never inside a word). */
export function EmailText({ email }: { email: string }) {
  const at = email.indexOf('@');
  if (at < 1) return <>{email}</>;
  return (
    <>
      {email.slice(0, at + 1)}
      <wbr />
      {email.slice(at + 1)}
    </>
  );
}

export const Loading = () => <p role="status">Loading…</p>;
export const ErrorNote = ({ text }: { text: string }) => (
  <p className="alert bad" role="alert">
    {text}
  </p>
);

/**
 * A password field with an eye button to show or hide what was typed. The button is a real
 * button (keyboard and screen readers: "Show password" / "Hide password", aria-pressed).
 */
export function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  required,
  minLength,
  maxLength = 128,
  onBlur,
  invalid,
  describedBy,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
  describedBy?: string;
  autoComplete: 'current-password' | 'new-password';
  required?: boolean;
  minLength?: number;
  maxLength?: number;
}) {
  const [shown, setShown] = useState(false);
  return (
    <span className="pw">
      <input
        id={id}
        type={shown ? 'text' : 'password'}
        autoComplete={autoComplete}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        required={required}
        minLength={minLength}
        maxLength={maxLength}
      />
      <button type="button" className="pw-toggle" aria-controls={id} aria-pressed={shown} aria-label={shown ? 'Hide password' : 'Show password'} title={shown ? 'Hide password' : 'Show password'} onClick={() => setShown(!shown)}>
        {shown ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 3l18 18" />
            <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
            <path d="M9.9 5.1A9.9 9.9 0 0 1 12 5c5 0 9 4.5 10 7a12.6 12.6 0 0 1-3.2 4.3M6.6 6.6C4.4 8 2.8 10 2 12c1 2.5 5 7 10 7 1.7 0 3.3-.5 4.6-1.3" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        )}
      </button>
    </span>
  );
}
