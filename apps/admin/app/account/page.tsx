'use client';

import { passwordSchema } from '@naamsaathi/shared';
import { useState } from 'react';
import { Section } from '@/components/ui';
import { useApi } from '@/lib/api';

export default function Account() {
  const { call } = useApi();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (next !== again) return setMsg({ ok: false, text: 'The new passwords do not match.' });
    const p = passwordSchema.safeParse(next);
    if (!p.success) return setMsg({ ok: false, text: p.error.issues[0]?.message ?? 'Too short' });
    const r = await call('/staff/password', { method: 'POST', body: { currentPassword: cur, newPassword: next } });
    setMsg(r.ok ? { ok: true, text: 'Password changed. Your other sessions were signed out.' } : { ok: false, text: r.code === 'WRONG_PASSWORD' ? 'The current password is not correct.' : r.message });
    if (r.ok) {
      setCur('');
      setNext('');
      setAgain('');
    }
  }

  return (
    <>
      <h1>Account</h1>
      <Section title="Change password">
        <form onSubmit={save} style={{ maxWidth: 420 }}>
          <label className="f" htmlFor="cur">
            Current password
          </label>
          <input id="cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required />
          <label className="f" htmlFor="new">
            New password (12+ characters; a sentence works well)
          </label>
          <input id="new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
          <label className="f" htmlFor="again">
            New password again
          </label>
          <input id="again" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required />
          <button type="submit" className="btn sm" style={{ marginTop: 14 }}>
            Change password
          </button>
        </form>
        {msg ? (
          <p className={`alert ${msg.ok ? 'ok' : 'bad'}`} role="status">
            {msg.text}
          </p>
        ) : null}
      </Section>
    </>
  );
}
