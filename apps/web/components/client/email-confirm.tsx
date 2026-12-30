'use client';

import { useState } from 'react';
import type { Dictionary } from '@/lib/dictionaries';
import { useApi } from './api-context';
import type { Me } from './require-login';

/** Where the order form leaves the code request it just made, for this page to use. */
export const EMAIL_CHALLENGE_KEY = 'ns_email_challenge';

/**
 * Shown while a new email waits for its code. Invoices and updates go only to a confirmed
 * address, so this is how the customer starts getting them by email.
 */
export function EmailConfirm({ t, me, onDone }: { t: Dictionary; me: Me; onDone: () => Promise<void> }) {
  const { call } = useApi();
  const [challengeId, setChallengeId] = useState<string | null>(() => (typeof window === 'undefined' ? null : sessionStorage.getItem(EMAIL_CHALLENGE_KEY)));
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!me.pendingEmail) return null;

  async function send() {
    setBusy(true);
    setMsg(null);
    const r = await call<{ emailVerification?: { challengeId: string } }>('/customer/me', { method: 'PATCH', body: { email: me.pendingEmail } });
    setBusy(false);
    if (r.ok && r.data.emailVerification) {
      sessionStorage.setItem(EMAIL_CHALLENGE_KEY, r.data.emailVerification.challengeId);
      setChallengeId(r.data.emailVerification.challengeId);
      setMsg({ ok: true, text: t.ecSent });
    } else setMsg({ ok: false, text: r.ok ? t.errorP : r.message });
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    if (!challengeId) return;
    setBusy(true);
    const r = await call('/customer/me/email/verify', { method: 'POST', body: { challengeId, code } });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: t.ecBad });
    sessionStorage.removeItem(EMAIL_CHALLENGE_KEY);
    setMsg({ ok: true, text: t.ecDone });
    await onDone();
  }

  return (
    <section className="card" style={{ padding: 20, marginBottom: 16 }} aria-labelledby="ec-h">
      <h2 id="ec-h" style={{ fontSize: 20, marginTop: 0 }}>
        {t.ecH}
      </h2>
      <p className="small">
        {t.ecP} <b>{me.pendingEmail}</b>
      </p>
      {challengeId ? (
        <form onSubmit={confirm} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <label className="f" htmlFor="ec-code">
              {t.ecCode}
            </label>
            <input id="ec-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} style={{ width: 140 }} />
          </div>
          <button className="btn sm" type="submit" disabled={busy || code.length !== 6}>
            {t.ecConfirm}
          </button>
          <button className="btn light sm" type="button" disabled={busy} onClick={() => void send()}>
            {t.ecResend}
          </button>
        </form>
      ) : (
        <button className="btn sm" type="button" disabled={busy} onClick={() => void send()}>
          {t.ecSend}
        </button>
      )}
      {msg ? (
        <p className={msg.ok ? 'small' : 'err'} role={msg.ok ? 'status' : 'alert'}>
          {msg.text}
        </p>
      ) : null}
    </section>
  );
}
