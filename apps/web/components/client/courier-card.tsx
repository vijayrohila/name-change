'use client';

import { CARRIERS, courierSchema, type CourierInput } from '@naamsaathi/shared';
import { useState } from 'react';
import type { Dictionary } from '@/lib/dictionaries';
import { formatDate } from '@/lib/i18n';
import { useApi, type ApiResult } from './api-context';

export interface CourierView { id: string; direction: 'FROM_CUSTOMER' | 'TO_CUSTOMER'; carrier: string; carrierName: string; trackingNo: string | null; trackUrl: string | null; sentOn: string; by: string; receivedAt: string | null }

const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/** Papers on their way to or from the customer; at the collection step the customer can add what they sent. */
export function CourierCard({ t, couriers, canSend, save, received }: { t: Dictionary; couriers: CourierView[]; canSend: boolean; save: (c: CourierInput) => Promise<ApiResult<unknown>>; received: (id: string) => Promise<void> }) {
  const { lang } = useApi();
  const [adding, setAdding] = useState(false);
  const [copied, setCopied] = useState('');
  const waiting = canSend && !couriers.some((c) => c.direction === 'FROM_CUSTOMER');
  if (!couriers.length && !waiting) return null;

  async function copy(no: string) {
    await navigator.clipboard.writeText(no).catch(() => undefined);
    setCopied(no);
    setTimeout(() => setCopied(''), 2000);
  }

  return (
    <section className="card" style={{ padding: 24 }} aria-labelledby="cur-h">
      <h2 id="cur-h" style={{ fontSize: 24 }}>
        {t.curH}
      </h2>
      {couriers.map((c) => (
        <div key={c.id} className="courier">
          <p>
            <b>{c.direction === 'TO_CUSTOMER' ? t.curTo : t.curFrom}</b> <span className={`pill ${c.receivedAt ? 'ok' : 'warn'}`}>{c.receivedAt ? t.curGot : t.curWay}</span>
          </p>
          <p>
            {c.trackingNo ? (
              <>
                {c.carrierName} · <b className="courier-no">{c.trackingNo}</b>
              </>
            ) : (
              t.curHand
            )}
            <br />
            <span className="small mut">
              {c.trackingNo ? t.curSent : ''} {formatDate(c.sentOn, lang)}
              {c.receivedAt && c.trackingNo ? ` · ${t.curGot} ${formatDate(c.receivedAt, lang)}` : ''}
            </span>
          </p>
          <div className="courier-acts">
            {c.trackUrl ? (
              <a className="btn sm" href={c.trackUrl} target="_blank" rel="noopener noreferrer">
                {t.curTrack}
              </a>
            ) : null}
            {c.trackingNo ? (
              <button type="button" className="btn light sm" onClick={() => copy(c.trackingNo!)}>
                {copied === c.trackingNo ? t.curCopied : t.curCopy}
              </button>
            ) : null}
            {c.direction === 'TO_CUSTOMER' && !c.receivedAt ? (
              <button type="button" className="btn light sm" onClick={() => received(c.id)}>
                {t.curGotIt}
              </button>
            ) : null}
          </div>
          {c.trackUrl && c.trackingNo && !c.trackUrl.includes(c.trackingNo) && !c.receivedAt ? <p className="small mut">{t.curPaste}</p> : null}
        </div>
      ))}
      {waiting && !adding ? (
        <>
          <p className="mut">{t.curAsk}</p>
          <button type="button" className="btn light sm" onClick={() => setAdding(true)}>
            {t.curAdd}
          </button>
        </>
      ) : null}
      {waiting && adding ? <CourierForm t={t} save={save} close={() => setAdding(false)} /> : null}
    </section>
  );
}

function CourierForm({ t, save, close }: { t: Dictionary; save: (c: CourierInput) => Promise<ApiResult<unknown>>; close: () => void }) {
  const [v, setV] = useState({ carrier: '', carrierName: '', trackingNo: '', sentOn: today() });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const wrong: Record<string, string> = { carrier: t.curECo, carrierName: t.required, trackingNo: t.curENo, sentOn: t.curEDate };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const { carrierName, ...rest } = v;
    const r = courierSchema.safeParse({ ...rest, ...(v.carrier === 'OTHER' && carrierName.trim() && { carrierName }) });
    if (!r.success) {
      const keys = [...new Set(r.error.issues.map((i) => String(i.path[0])))];
      setErrors(Object.fromEntries(keys.map((k) => [k, wrong[k] ?? t.required])));
      document.getElementById(`cur-${keys[0]}`)?.focus();
      return;
    }
    setErrors({});
    setBusy(true);
    const done = await save(r.data);
    setBusy(false);
    if (done.ok) close();
  }
  const err = (k: string) =>
    errors[k] ? (
      <p className="err" id={`cur-e-${k}`}>
        {errors[k]}
      </p>
    ) : null;
  const props = (k: keyof typeof v) => ({ id: `cur-${k}`, value: v[k], 'aria-invalid': Boolean(errors[k]), 'aria-describedby': errors[k] ? `cur-e-${k}` : undefined });

  return (
    <form onSubmit={submit} noValidate>
      <label className="f" htmlFor="cur-carrier">
        {t.curCo}
      </label>
      <select {...props('carrier')} onChange={(e) => setV({ ...v, carrier: e.target.value })}>
        <option value="">{t.select}</option>
        {Object.entries(CARRIERS).filter(([k]) => k !== 'HAND').map(([k, c]) => (
          <option key={k} value={k}>
            {k === 'OTHER' ? t.curOther : c.name}
          </option>
        ))}
      </select>
      {err('carrier')}
      {v.carrier === 'OTHER' ? (
        <>
          <label className="f" htmlFor="cur-carrierName">
            {t.curCoName}
          </label>
          <input type="text" maxLength={40} {...props('carrierName')} onChange={(e) => setV({ ...v, carrierName: e.target.value })} />
          {err('carrierName')}
        </>
      ) : null}
      <div className="g2">
        <div>
          <label className="f" htmlFor="cur-trackingNo">
            {t.curNo}
          </label>
          <input type="text" maxLength={30} autoComplete="off" {...props('trackingNo')} onChange={(e) => setV({ ...v, trackingNo: e.target.value })} />
          {err('trackingNo')}
        </div>
        <div>
          <label className="f" htmlFor="cur-sentOn">
            {t.curSent}
          </label>
          <input type="date" max={today()} {...props('sentOn')} onChange={(e) => setV({ ...v, sentOn: e.target.value })} />
          {err('sentOn')}
        </div>
      </div>
      <div className="courier-acts" style={{ marginTop: 16 }}>
        <button type="submit" className="btn sm" disabled={busy}>
          {busy ? <span className="spinner" aria-hidden /> : null} {t.curSave}
        </button>
        <button type="button" className="btn light sm" onClick={close}>
          {t.curClose}
        </button>
      </div>
    </form>
  );
}
