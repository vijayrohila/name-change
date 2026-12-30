'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Dictionary } from '@/lib/dictionaries';
import { useApi } from './api-context';
import { LoginForm } from './login-form';

export interface Me {
  id: string;
  name: string | null;
  mobile: string | null;
  email: string | null;
  /** a new email waiting for its code */
  pendingEmail?: string | null;
  language: 'EN' | 'HI';
}

/**
 * The API's hint that a customer session may exist (cookie `ns_web_in`, no token, no personal data).
 * Without it the visitor has never logged in here or has logged out: no need to ask the API, so
 * no 401 in the console. With it, the API still decides (a stale hint just ends in 'anon' and the
 * failed refresh clears it).
 */
function mayBeLoggedIn(): boolean {
  return document.cookie.split('; ').some((c) => c === 'ns_web_in=1');
}

/** Loads the logged-in customer; null while loading, 'anon' when not logged in. */
export function useMe() {
  const { call } = useApi();
  const [me, setMe] = useState<Me | null | 'anon'>(null);
  const reload = useCallback(async () => {
    if (!mayBeLoggedIn()) return setMe('anon');
    const r = await call<Me>('/customer/me');
    setMe(r.ok ? r.data : 'anon');
  }, [call]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { me, reload, setMe };
}

/** Private pages: shows the login form in place until the customer is logged in. */
export function RequireLogin({ t, children }: { t: Dictionary; children: (me: Me, reload: () => Promise<void>) => React.ReactNode }) {
  const { me, reload } = useMe();
  if (me === null) {
    return (
      <p className="mut" role="status">
        <span className="spinner" aria-hidden /> {t.loading}
      </p>
    );
  }
  if (me === 'anon') {
    return (
      <div className="card" style={{ padding: 24, maxWidth: 480, margin: '0 auto' }}>
        <h2 style={{ fontSize: 28 }}>{t.lgWelcome}</h2>
        <p className="mut">{t.lgWelcomeP}</p>
        <LoginForm t={t} onDone={() => void reload()} />
      </div>
    );
  }
  return <>{children(me, reload)}</>;
}

export function LogoutButton({ t }: { t: Dictionary }) {
  const { call } = useApi();
  return (
    <button
      type="button"
      className="btn light sm"
      onClick={async () => {
        await call('/auth/logout', { method: 'POST' });
        window.location.reload();
      }}
    >
      {t.logout}
    </button>
  );
}
