'use client';

// the sub-path: without the schemas (zod), which every page would otherwise load
import { sealBody, SEALED_PATHS, type SealKey } from '@naamsaathi/shared/sealed';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { config as zodConfig, z } from 'zod';
import { FormError, PasswordField, SubmitButton, TextField, useForm } from './form';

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

export const API_BASE = (process.env['NEXT_PUBLIC_API_URL'] || 'http://localhost:4000').replace(/\/$/, '');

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

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
export type Call = <T>(path: string, init?: { method?: Method; body?: unknown }) => Promise<ApiResult<T>>;

const Ctx = createContext<{ call: Call; me: Me | null; setMe: React.Dispatch<React.SetStateAction<Me | null>>; panel: PanelConfig } | null>(null);

export interface Me {
  id: string;
  role: 'ADMIN' | 'LAWYER' | 'CUSTOMER';
  /** the person's own name, for the top bar */
  name?: string | null;
  /** a password someone else chose (the admin) must be replaced before anything else */
  passwordChangeRequired?: boolean;
}

/** A fresh key each time: logins are rare, and the API's key changes when it restarts. */
async function sealFor(base: string, path: string, body: unknown) {
  const res = await fetch(`${base}/api/auth/key`, { cache: 'no-store' });
  if (!res.ok) throw new Error('no key');
  return sealBody((await res.json()) as SealKey, path, body);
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
      // login and signup bodies are encrypted before they leave the browser
      const sealed = init.body !== undefined && SEALED_PATHS.includes(path);
      const send = async () =>
        fetch(`${API_BASE}/api${path}`, {
          method: init.method ?? 'GET',
          credentials: 'include',
          cache: 'no-store',
          headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
          body: init.body !== undefined ? JSON.stringify(sealed ? await sealFor(API_BASE, path, init.body) : init.body) : undefined,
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
      if (res.status === 403 && json?.['code'] === 'PASSWORD_CHANGE_REQUIRED') setMe((m) => (m ? { ...m, passwordChangeRequired: true } : m));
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
      setMe(r.ok ? { id: r.data.id, role: r.data.role, name: r.data.name ?? null, passwordChangeRequired: r.data.passwordChangeRequired ?? false } : null);
      setChecked(true);
    })();
  }, [call, setMe]);
  // the login answer has no name: fetch it once the person is in
  const needName = Boolean(me && !me.passwordChangeRequired && me.name === undefined);
  useEffect(() => {
    if (!needName) return;
    void call<Me>(panel.meEndpoint).then((r) => {
      if (r.ok) setMe((m) => (m ? { ...m, name: r.data.name ?? null } : m));
    });
  }, [needName, call, setMe, panel.meEndpoint]);
  if (!checked) return <p role="status">Loading…</p>;
  if (!me) return <StaffLogin onDone={(m) => setMe(m)} />;
  if (me.passwordChangeRequired) return <SetOwnPassword onDone={() => setMe({ ...me, passwordChangeRequired: false })} />;
  return <>{children}</>;
}

/** First login with a password the admin chose: the panel opens only after the person sets their own. */
// ───────────── login forms (same rules as the API) ─────────────

const workEmail = z.string().trim().min(1, 'Enter your work email').max(254).pipe(z.email('Enter a valid email address'));
const loginSchema = z.object({ email: workEmail, password: z.string().min(1, 'Enter your password').max(128) });
const codeSchema = z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from the email') });
const ownPasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter the password you were given'),
    newPassword: z.string().min(8, 'Use at least 8 characters').max(128),
    repeat: z.string().min(1, 'Type the new password again'),
  })
  .refine((v) => v.newPassword === v.repeat, { path: ['repeat'], message: 'The two new passwords are not the same' })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ['newPassword'], message: 'Choose a password different from the one you were given' });

function SetOwnPassword({ onDone }: { onDone: () => void }) {
  const { call } = useApi();
  const f = useForm(ownPasswordSchema, { currentPassword: '', newPassword: '', repeat: '' });

  const save = f.submit(async (v) => {
    const r = await call('/staff/password', { method: 'POST', body: { currentPassword: v.currentPassword, newPassword: v.newPassword } });
    if (r.ok) return onDone();
    if (r.code === 'WRONG_PASSWORD') return f.setError('currentPassword', 'This is not the password you were given');
    f.setError('_form', r.message);
  });

  return (
    <div className="card login-card">
      <h1>Set your own password</h1>
      <p className="mut">You logged in with a password our team gave you. Choose your own before you continue; only you will know it.</p>
      <form onSubmit={save} noValidate>
        <PasswordField form={f} name="currentPassword" label="Password you were given" autoComplete="current-password" />
        <PasswordField form={f} name="newPassword" label="New password" hint="At least 8 characters. A short sentence works well." autoComplete="new-password" />
        <PasswordField form={f} name="repeat" label="New password again" autoComplete="new-password" />
        <FormError form={f} />
        <SubmitButton busy={f.busy}>Save and continue</SubmitButton>
      </form>
    </div>
  );
}

const changePasswordForm = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z.string().min(8, 'Use at least 8 characters').max(128),
    repeat: z.string().min(1, 'Type the new password again'),
  })
  .refine((v) => v.newPassword === v.repeat, { path: ['repeat'], message: 'The two new passwords are not the same' })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ['newPassword'], message: 'Choose a password different from the current one' });

/** Account pages (admin and lawyer): change your own password. Other sessions end. */
export function ChangePasswordForm() {
  const { call } = useApi();
  const f = useForm(changePasswordForm, { currentPassword: '', newPassword: '', repeat: '' });
  const [done, setDone] = useState(false);
  const save = f.submit(async (v) => {
    setDone(false);
    const r = await call('/staff/password', { method: 'POST', body: { currentPassword: v.currentPassword, newPassword: v.newPassword } });
    if (r.ok) {
      f.reset({ currentPassword: '', newPassword: '', repeat: '' });
      return setDone(true);
    }
    if (r.code === 'WRONG_PASSWORD') return f.setError('currentPassword', 'The current password is not correct');
    f.setError('_form', r.message);
  });
  return (
    <form onSubmit={save} noValidate className="narrow-form">
      <PasswordField form={f} name="currentPassword" label="Current password" autoComplete="current-password" />
      <PasswordField form={f} name="newPassword" label="New password" hint="At least 8 characters. A short sentence works well." autoComplete="new-password" />
      <PasswordField form={f} name="repeat" label="New password again" autoComplete="new-password" />
      <FormError form={f} />
      <div className="form-actions">
        <SubmitButton busy={f.busy} className="btn sm">
          Change password
        </SubmitButton>
      </div>
      {done ? (
        <p className="alert ok" role="status">
          Password changed. Your other sessions were signed out.
        </p>
      ) : null}
    </form>
  );
}

/** "4:05" */
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function StaffLogin({ onDone }: { onDone: (m: Me) => void }) {
  const { call, panel } = useApi();
  const login = useForm(loginSchema, { email: '', password: '' });
  const codeForm = useForm(codeSchema, { code: '' });
  const [challengeId, setChallengeId] = useState('');
  const [notice, setNotice] = useState('');
  /** when the code expires, by this browser's clock (worked out from the seconds the API gives) */
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  // tick once a second while a code is waiting
  useEffect(() => {
    if (!challengeId) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [challengeId]);
  const left = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const expired = !!challengeId && left === 0;

  /** Password check; on success a code goes to the email (also used for "Send a new code"). */
  async function requestCode(v: { email: string; password: string }) {
    const r = await call<{ challengeId: string; expiresInSeconds: number }>('/auth/staff/login', { method: 'POST', body: { email: v.email.trim(), password: v.password } });
    if (!r.ok) {
      login.setError('_form', r.status === 429 ? 'Too many attempts. Wait a few minutes and try again.' : 'Email or password is not correct.');
      setChallengeId('');
      return false;
    }
    setChallengeId(r.data.challengeId);
    setExpiresAt(Date.now() + (r.data.expiresInSeconds ?? 300) * 1000);
    setNow(Date.now());
    codeForm.reset({ code: '' });
    return true;
  }

  const sendPassword = login.submit(async (v) => {
    await requestCode(v);
  });

  async function resend() {
    setNotice('');
    if (await requestCode(login.values)) setNotice('A new code is on its way to your email.');
  }

  const verify = codeForm.submit(async (v) => {
    if (expired) return;
    setNotice('');
    const r = await call<{ user: Me }>('/auth/staff/verify', { method: 'POST', body: { challengeId, code: v.code } });
    if (!r.ok && r.code === 'WRONG_PANEL') return codeForm.setError('_form', panel.wrongRoleMessage);
    if (!r.ok) return codeForm.setError('code', 'That code is not right or has expired');
    onDone(r.data.user);
  });

  return (
    <div className="card login-card">
      <h1>{panel.title}</h1>
      {!challengeId ? (
        <form onSubmit={sendPassword} noValidate>
          <TextField form={login} name="email" label="Work email" type="email" autoComplete="username" />
          <PasswordField form={login} name="password" label="Password" autoComplete="current-password" />
          <FormError form={login} />
          <SubmitButton busy={login.busy}>Continue</SubmitButton>
        </form>
      ) : (
        <form onSubmit={verify} noValidate>
          <p className="mut">We sent a 6-digit code to {login.values.email.trim()}.</p>
          <div className="code-field">
            <TextField form={codeForm} name="code" label="Code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} disabled={expired} />
          </div>
          {expired ? (
            <>
              <p className="field-error" role="alert">
                The code has expired.
              </p>
              <button className="btn" type="button" disabled={login.busy} onClick={() => void resend()}>
                Send a new code
              </button>
            </>
          ) : (
            <>
              {/* not read out every second; the expiry itself is announced once */}
              <p className="small mut otp-timer" aria-live="off">
                Code expires in <b>{mmss(left)}</b>
              </p>
              <FormError form={codeForm} />
              <SubmitButton busy={codeForm.busy}>Log in</SubmitButton>
            </>
          )}
          {notice ? (
            <p className="small" role="status">
              {notice}
            </p>
          ) : null}
          {login.errors._form ? <FormError form={login} /> : null}
        </form>
      )}
    </div>
  );
}
