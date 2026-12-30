'use client';

import { parseCaseNo } from '@naamsaathi/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Dictionary } from '@/lib/dictionaries';
import { useApi, useHref } from './api-context';
import { LoginForm } from './login-form';
import { useMe } from './require-login';

export interface TrackText {
  caseLabel: string;
  open: string;
  notFound: string;
  bad: string;
  all: string;
}

/**
 * "Track my case": the case number plus a login with the mobile number the order was placed with.
 * The API answers only for the customer's own cases, so a guessed number reveals nothing.
 */
export function TrackCase({ t, x }: { t: Dictionary; x: TrackText }) {
  const { call } = useApi();
  const to = useHref();
  const router = useRouter();
  const { me, reload } = useMe();
  const [caseNo, setCaseNo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function open(raw = caseNo) {
    setError('');
    const n = parseCaseNo(raw);
    if (!n) return setError(x.bad);
    setBusy(true);
    const r = await call<{ id: string }>(`/customer/orders/by-case/NS-${n}`);
    setBusy(false);
    if (r.ok) return router.push(to(`/my-orders/${r.data.id}`));
    if (r.status === 401) return reload(); // shows the login form
    setError(r.status === 404 ? x.notFound : t.errorP);
  }

  return (
    <div className="stack-sm">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void open();
        }}
      >
        <label className="f" htmlFor="case-no">
          {x.caseLabel}
        </label>
        <input type="text" id="case-no" inputMode="text" autoComplete="off" maxLength={20} value={caseNo} onChange={(e) => setCaseNo(e.target.value)} aria-invalid={Boolean(error)} aria-describedby={error ? 'case-err' : undefined} />
        <button className="btn" type="submit" disabled={busy || !caseNo.trim()} style={{ marginTop: 10 }}>
          {busy ? <span className="spinner" aria-hidden /> : null} {x.open}
        </button>
        {error ? (
          <p className="err" id="case-err" role="alert">
            {error}
          </p>
        ) : null}
      </form>
      {me === 'anon' ? (
        <div className="card" style={{ padding: 24 }}>
          <LoginForm
            t={t}
            onDone={async () => {
              await reload();
              if (caseNo.trim()) await open();
            }}
          />
        </div>
      ) : me ? (
        <p className="small">
          <Link href={to('/my-orders')}>{x.all}</Link>
        </p>
      ) : null}
    </div>
  );
}
