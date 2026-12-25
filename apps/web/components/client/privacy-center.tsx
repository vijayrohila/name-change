'use client';

import { DATA_REQUEST_TYPES, PRIVACY_NOTICE_VERSION, type DataRequestTypeName } from '@naamsaathi/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { Dictionary } from '@/lib/dictionaries';
import { formatDate } from '@/lib/i18n';
import { useApi, useHref } from './api-context';

interface Summary {
  processing: boolean;
  marketing: boolean;
  requests: { id: string; type: DataRequestTypeName; status: string; dueAt: string; createdAt: string; response: string | null }[];
}

/** "My orders → Privacy": DPDP rights in a few taps (withdrawing is as easy as giving). */
export function PrivacyCenter({ t }: { t: Dictionary }) {
  const { call, apiBase, lang } = useApi();
  const to = useHref();
  const [s, setS] = useState<Summary | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [type, setType] = useState<DataRequestTypeName>('ACCESS');
  const [details, setDetails] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  const language = lang === 'hi' ? 'HI' : 'EN';

  const load = useCallback(async () => {
    const r = await call<Summary>('/customer/privacy');
    if (r.ok) setS(r.data);
  }, [call]);
  useEffect(() => {
    void load();
  }, [load]);

  const done = async (ok: boolean, text: string) => {
    setNotice(ok ? { kind: 'ok', text } : { kind: 'bad', text: t.errorP });
    await load();
  };

  async function setMarketing(give: boolean) {
    const r = await call('/customer/privacy/consents/marketing', { method: 'POST', body: { give, language, noticeVersion: PRIVACY_NOTICE_VERSION } });
    await done(r.ok, t.tMkt);
  }

  async function withdraw() {
    if (!confirm) return setConfirm(true);
    setConfirm(false);
    const r = await call('/customer/privacy/consents/processing/withdraw', { method: 'POST' });
    await done(r.ok, t.pvWd);
  }

  async function giveAgain() {
    const r = await call('/customer/privacy/consents/processing', { method: 'POST', body: { processing: true, language, noticeVersion: PRIVACY_NOTICE_VERSION } });
    await done(r.ok, t.processingOn);
  }

  async function sendRequest(e: React.FormEvent) {
    e.preventDefault();
    if (details.trim().length < 10) return setNotice({ kind: 'bad', text: t.requestDetails });
    const r = await call('/customer/privacy/requests', { method: 'POST', body: { type, details: details.trim() } });
    if (r.ok) setDetails('');
    setNotice(r.ok ? { kind: 'ok', text: t.requestSent } : { kind: 'bad', text: r.status === 429 ? t.tooMany : t.errorP });
    await load();
  }

  /** The export is a file: fetched with the login cookie, then saved by the browser. */
  async function downloadData() {
    const res = await fetch(`${apiBase}/api/customer/privacy/export`, { credentials: 'include', cache: 'no-store' });
    if (!res.ok) return setNotice({ kind: 'bad', text: t.errorP });
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = 'naamsaathi-my-data.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  if (!s) {
    return (
      <p role="status">
        <span className="spinner" aria-hidden /> {t.loading}
      </p>
    );
  }

  return (
    <div className="stack-sm">
      {notice ? (
        <p className={`alert ${notice.kind}`} role="status">
          {notice.text}
        </p>
      ) : null}

      <section className="card" style={{ padding: 24 }} aria-labelledby="cons-h">
        <h2 id="cons-h" style={{ fontSize: 24 }}>
          {t.cnH}
        </h2>
        <p>{s.processing ? t.processingOn : t.processingOff}</p>
        <p>
          <Link href={to('/privacy')}>{t.cnRead}</Link>
        </p>
        {s.processing ? (
          <button type="button" className="btn ghost sm" onClick={withdraw}>
            {confirm ? t.pvConfirm : t.pvWithdraw}
          </button>
        ) : (
          <button type="button" className="btn sm" onClick={giveAgain}>
            {t.giveConsent}
          </button>
        )}
        <label className="chk" style={{ marginTop: 20 }}>
          <input type="checkbox" checked={s.marketing} onChange={(e) => setMarketing(e.target.checked)} disabled={!s.processing && !s.marketing} />
          <span>
            <b>{t.pvMkt}</b> · {t.cn2}
          </span>
        </label>
      </section>

      <section className="card" style={{ padding: 24 }} aria-labelledby="data-h">
        <h2 id="data-h" style={{ fontSize: 24 }}>
          {t.downloadData}
        </h2>
        <button type="button" className="btn light sm" onClick={downloadData}>
          {t.downloadData}
        </button>
      </section>

      <section className="card" style={{ padding: 24 }} aria-labelledby="req-h">
        <h2 id="req-h" style={{ fontSize: 24 }}>
          {t.requestsH}
        </h2>
        <form onSubmit={sendRequest}>
          <label className="f" htmlFor="rq-type">
            {t.newRequest}
          </label>
          <select id="rq-type" value={type} onChange={(e) => setType(e.target.value as DataRequestTypeName)}>
            {DATA_REQUEST_TYPES.map((k) => (
              <option key={k} value={k}>
                {(t.requestType as Record<string, string>)[k]}
              </option>
            ))}
          </select>
          <label className="f" htmlFor="rq-details">
            {t.requestDetails}
          </label>
          <textarea id="rq-details" value={details} maxLength={2000} onChange={(e) => setDetails(e.target.value)} />
          <button type="submit" className="btn sm" style={{ marginTop: 10 }}>
            {t.sendRequest}
          </button>
        </form>
        <ul className="log" style={{ marginTop: 16 }}>
          {s.requests.map((r) => (
            <li key={r.id}>
              <b>{(t.requestType as Record<string, string>)[r.type]}</b> · <span className="pill">{r.status}</span>
              <time dateTime={r.dueAt}>
                {t.dueBy} {formatDate(r.dueAt, lang)}
              </time>
              {r.response ? (
                <p style={{ margin: '6px 0 0' }}>
                  <b>{t.answer}:</b> {r.response}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
