'use client';

import { useState } from 'react';

export const rupees = (paise: number | null | undefined) =>
  paise === null || paise === undefined ? '–' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(paise / 100);

export const when = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(iso)) : '–';

export const day = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(iso)) : '–');

const TONE: Record<string, string> = {
  VERIFIED: 'ok', APPROVED: 'ok', COMPLETED: 'ok', CAPTURED: 'ok', PAID: 'ok', CLOSED: 'ok', ACTIVE: 'ok', PROCESSED: 'ok', OK: 'ok', REPAIRED: 'ok',
  REJECTED: 'bad', CANCELLED: 'bad', FAILED: 'bad', DECLINED: 'bad', INACTIVE: 'bad', REFUNDED: 'bad', ISSUES: 'bad', NOT_REPAIRED: 'bad',
  UNDER_REVIEW: 'warn', ON_HOLD: 'warn', SUBMITTED: 'warn', PENDING: 'warn', OPEN: 'warn', RUNNING: 'warn', SKIPPED: '', IN_PROGRESS: 'cor', PAYMENT_PENDING: 'cor', NEW: 'cor', AWAITING_APPROVAL: 'cor',
};
export const Pill = ({ v }: { v: string }) => <span className={`pill ${TONE[v] ?? ''}`}>{v.replace(/_/g, ' ').toLowerCase()}</span>;

/** A button that runs an API action and shows its result; optional second click to confirm. */
export function ActionButton({
  label,
  run,
  confirm,
  className = 'btn sm',
  disabled,
}: {
  label: string;
  run: () => Promise<{ ok: boolean; message?: string }>;
  confirm?: string;
  className?: string;
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  return (
    <span className="action">
      <button
        type="button"
        className={className}
        disabled={busy || disabled}
        onClick={async () => {
          if (confirm && !armed) return setArmed(true);
          setArmed(false);
          setBusy(true);
          const r = await run();
          setBusy(false);
          setMsg(r.ok ? '' : (r.message ?? 'Failed'));
        }}
      >
        {armed ? confirm : label}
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

export const Loading = () => <p role="status">Loading…</p>;
export const ErrorNote = ({ text }: { text: string }) => (
  <p className="alert bad" role="alert">
    {text}
  </p>
);
