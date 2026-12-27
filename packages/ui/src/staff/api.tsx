'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { config as zodConfig } from 'zod';

/**
 * Staff panels (admin, lawyer) ↔ API. Login is the API's httpOnly cookies (never readable here).
 * A 401 triggers one refresh and one retry. Every action is authorised and audited by the API.
 */

/** Which panel this is: who may log in, and how it checks the login. */
export interface PanelConfig {
  role: 'ADMIN' | 'LAWYER';
  title: string;
  /** GET endpoint that answers 200 only for this role (e.g. /admin/me) */
  meEndpoint: string;
  /** shown when someone with another role logs in */
  wrongRoleMessage: string;
}

// The CSP forbids eval; Zod would otherwise try `new Function` once and log a violation.
zodConfig({ jitless: true });

export const API_BASE = (process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:4000').replace(/\/$/, '');

/**
 * Downloads a file the API generates (PDF, CSV) with the login cookie and saves it under
 * `fileName`. The API's own file name header is not readable across origins, so the panel names it.
 */
export async function downloadFile(path: string, fileName: string): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api${path}`, { credentials: 'include', cache: 'no-store' });
  if (!res.ok) return false;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await res.blob());
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return true;
}

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; code: string | null; message: string; extra: Record<string, unknown> };

type Method = 'GET' | 'POST' | 'PATCH';
export type Call = <T>(path: string, init?: { method?: Method; body?: unknown }) => Promise<ApiResult<T>>;

const Ctx = createContext<{ call: Call; me: Me | null; setMe: (m: Me | null) => void; panel: PanelConfig } | null>(null);

export interface Me {
  id: string;
  role: 'ADMIN' | 'LAWYER' | 'CUSTOMER';
}

export function ApiProvider({ children, panel }: { children: React.ReactNode; panel: PanelConfig }) {
  const refreshing = useRef<Promise<boolean> | null>(null);
  const [me, setMe] = useState<Me | null>(null);

  const refresh = useCallback(() => {
    refreshing.current ??= fetch(`${API_BASE}/api/auth/refresh`, { method: 'POST', credentials: 'include' })
      .then((r) => r.ok)
      .catch(() => false)
      .finally(() => setTimeout(() => (refreshing.current = null), 0));
    return refreshing.current;
  }, []);

  const call = useCallback<Call>(
    async (path, init = {}) => {
      const send = () =>
        fetch(`${API_BASE}/api${path}`, {
          method: init.method ?? 'GET',
          credentials: 'include',
          cache: 'no-store',
          headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
          body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        });
      let res: Response;
      try {
        res = await send();
        if (res.status === 401 && !path.startsWith('/auth/') && (await refresh())) res = await send();
      } catch {
        return { ok: false, status: 0, code: 'NETWORK', message: 'Cannot reach the server. Check the connection.', extra: {} };
      }
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (res.ok) return { ok: true, status: res.status, data: json as never };
      if (res.status === 401 && !path.startsWith('/auth/')) setMe(null);
      const message = typeof json?.['message'] === 'string' ? (json['message'] as string) : `Request failed (${res.status})`;
      return { ok: false, status: res.status, code: typeof json?.['code'] === 'string' ? (json['code'] as string) : null, message, extra: json ?? {} };
    },
    [refresh],
  );

  return <Ctx.Provider value={useMemo(() => ({ call, me, setMe, panel }), [call, me, panel])}>{children}</Ctx.Provider>;
}

export function useApi() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApi outside ApiProvider');
  return v;
}

/** Load data for a screen; `reload` after an action. */
export function useLoad<T>(path: string | null) {
  const { call } = useApi();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!path) return;
    const r = await call<T>(path);
    if (r.ok) {
      setData(r.data);
      setError(null);
    } else setError(r.message);
  }, [call, path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload, setData };
}

/** Panel pages: shows the login until someone with this panel's role is logged in. */
export function StaffGate({ children }: { children: React.ReactNode }) {
  const { call, me, setMe, panel } = useApi();
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    void (async () => {
      const r = await call<Me>(panel.meEndpoint);
      setMe(r.ok ? { id: r.data.id, role: r.data.role } : null);
      setChecked(true);
    })();
  }, [call, setMe]);
  if (!checked) return <p role="status">Loading…</p>;
  if (!me) return <StaffLogin onDone={(m) => setMe(m)} />;
  return <>{children}</>;
}

function StaffLogin({ onDone }: { onDone: (m: Me) => void }) {
  const { call, panel } = useApi();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const r = await call<{ challengeId: string }>('/auth/staff/login', { method: 'POST', body: { email, password } });
    setBusy(false);
    if (!r.ok) return setError(r.status === 429 ? 'Too many attempts. Wait a few minutes.' : 'Email or password is not correct.');
    setChallengeId(r.data.challengeId);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const r = await call<{ user: Me }>('/auth/staff/verify', { method: 'POST', body: { challengeId, code } });
    setBusy(false);
    if (!r.ok) return setError('That code is not right or has expired.');
    if (r.data.user.role !== panel.role) {
      await call('/auth/logout', { method: 'POST' });
      return setError(panel.wrongRoleMessage);
    }
    onDone(r.data.user);
  }

  return (
    <div className="card login-card">
      <h1>{panel.title}</h1>
      {!challengeId ? (
        <form onSubmit={login}>
          <label className="f" htmlFor="email">
            Work email
          </label>
          <input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <label className="f" htmlFor="password">
            Password
          </label>
          <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <button className="btn" type="submit" disabled={busy}>
            Continue
          </button>
        </form>
      ) : (
        <form onSubmit={verify}>
          <p className="mut">We sent a 6-digit code to your email.</p>
          <label className="f" htmlFor="code">
            Code
          </label>
          <input id="code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required />
          <button className="btn" type="submit" disabled={busy}>
            Log in
          </button>
        </form>
      )}
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
