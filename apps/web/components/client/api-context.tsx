'use client';

// the sub-path: without the schemas (zod), which every page would otherwise load
import { sealBody, SEALED_PATHS, type SealKey } from '@naamsaathi/shared/sealed';

import { createContext, useCallback, useContext, useMemo, useRef } from 'react';
import { config as zodConfig } from 'zod';
import type { Lang } from '@/lib/i18n';

/**
 * Talking to the API from the browser. Login lives in httpOnly cookies set by the API (the page
 * script can never read them); every call sends them with `credentials: 'include'`. When the
 * 15-minute access cookie has expired, one refresh is tried and the call is repeated once.
 */

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; code: string | null; message: string; fields?: { field: string | null; message: string }[] };

// Zod normally tries `new Function` to speed up parsing; our CSP forbids eval in the browser,
// so it would log a CSP violation on every page. Jitless mode skips that attempt.
zodConfig({ jitless: true });

type Call = <T>(path: string, init?: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown }) => Promise<ApiResult<T>>;

const Ctx = createContext<{ call: Call; apiBase: string; lang: Lang } | null>(null);

/** A fresh key each time: logins are rare, and the API's key changes when it restarts. */
async function sealFor(base: string, path: string, body: unknown) {
  const res = await fetch(`${base}/api/auth/key`, { cache: 'no-store' });
  if (!res.ok) throw new Error('no key');
  return sealBody((await res.json()) as SealKey, path, body);
}

export function ApiProvider({ apiBase, lang, children }: { apiBase: string; lang: Lang; children: React.ReactNode }) {
  const base = apiBase.replace(/\/$/, '');
  const refreshing = useRef<Promise<boolean> | null>(null);

  const refresh = useCallback(() => {
    // one refresh at a time, however many calls failed together
    refreshing.current ??= fetch(`${base}/api/auth/refresh`, { method: 'POST', credentials: 'include' })
      .then((r) => r.ok)
      .catch(() => false)
      .finally(() => {
        setTimeout(() => (refreshing.current = null), 0);
      });
    return refreshing.current;
  }, [base]);

  const call = useCallback<Call>(
    async (path, init = {}) => {
      // login and signup bodies are encrypted before they leave the browser
      const sealed = init.body !== undefined && SEALED_PATHS.includes(path);
      const send = async () =>
        fetch(`${base}/api${path}`, {
          method: init.method ?? 'GET',
          credentials: 'include',
          headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
          body: init.body !== undefined ? JSON.stringify(sealed ? await sealFor(base, path, init.body) : init.body) : undefined,
          cache: 'no-store',
        });
      let res: Response;
      try {
        res = await send();
        if (res.status === 401 && !path.startsWith('/auth/') && (await refresh())) res = await send();
      } catch {
        return { ok: false, status: 0, code: 'NETWORK', message: 'Network error' };
      }
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (res.ok) return { ok: true, status: res.status, data: json as never };
      return {
        ok: false,
        status: res.status,
        code: typeof json?.['code'] === 'string' ? (json['code'] as string) : null,
        message: typeof json?.['message'] === 'string' ? (json['message'] as string) : 'Error',
        fields: Array.isArray(json?.['fields']) ? (json['fields'] as never) : undefined,
      };
    },
    [base, refresh],
  );

  const value = useMemo(() => ({ call, apiBase: base, lang }), [call, base, lang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApi() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApi outside ApiProvider');
  return v;
}

/** Internal links in the reader's language (client side). */
export function useHref() {
  const { lang } = useApi();
  return (path: string) => (lang === 'en' ? path : path === '/' ? '/hi' : `/hi${path}`);
}
