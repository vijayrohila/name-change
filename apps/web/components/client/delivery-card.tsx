'use client';

import { deliveryAddressSchema, INDIAN_STATES, type DeliveryAddress } from '@naamsaathi/shared';
import { useState } from 'react';
import type { Dictionary } from '@/lib/dictionaries';
import { useApi, type ApiResult } from './api-context';

const EMPTY = { name: '', line1: '', line2: '', city: '', stateCode: '', pincode: '' };
type Values = typeof EMPTY;

/** The address papers are collected from or sent to: shown once saved, a form until then or on "change". */
export function DeliveryCard({ t, address, urgent, open, save }: { t: Dictionary; address: DeliveryAddress | null; urgent: boolean; open: boolean; save: (a: DeliveryAddress) => Promise<ApiResult<unknown>> }) {
  const { lang } = useApi();
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState<Values>({ ...EMPTY, ...address });
  const [errors, setErrors] = useState<Partial<Record<keyof Values, string>>>({});
  const [busy, setBusy] = useState(false);
  if (!open && !address) return null;

  const stateName = (code: string) => {
    const s = INDIAN_STATES.find((x) => x[0] === code);
    return s ? (lang === 'hi' ? s[2] : s[1]) : code;
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = deliveryAddressSchema.safeParse({ ...v, line2: v.line2 || undefined });
    if (!r.success) {
      const found: typeof errors = {};
      for (const i of r.error.issues) found[i.path[0] as keyof Values] ??= i.path[0] === 'pincode' && v.pincode ? i.message : t.required;
      setErrors(found);
      document.getElementById(`a-${String(r.error.issues[0]!.path[0])}`)?.focus();
      return;
    }
    setErrors({});
    setBusy(true);
    const done = await save(r.data);
    setBusy(false);
    if (done.ok) setEditing(false);
  }

  const err = (k: keyof Values) =>
    errors[k] ? (
      <p className="err" id={`ae-${k}`}>
        {errors[k]}
      </p>
    ) : null;
  const input = (k: keyof Values, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className={errors[k] ? 'field-err' : undefined}>
      <label className="f" htmlFor={`a-${k}`}>
        {label}
      </label>
      <input id={`a-${k}`} type="text" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} aria-invalid={Boolean(errors[k])} aria-describedby={errors[k] ? `ae-${k}` : undefined} {...extra} />
      {err(k)}
    </div>
  );

  return (
    <section className="card" style={{ padding: 24 }} aria-labelledby="adr-h">
      <h2 id="adr-h" style={{ fontSize: 24 }}>
        {t.adrH}
      </h2>
      {urgent && !address ? <p className="alert warn">{t.adrNow}</p> : null}
      {address && !editing ? (
        <>
          <p>
            <b>{address.name}</b>
            <br />
            {[address.line1, address.line2, address.city, stateName(address.stateCode)].filter(Boolean).join(', ')} {address.pincode}
          </p>
          {open ? (
            <button type="button" className="btn light sm" onClick={() => setEditing(true)}>
              {t.adrChange}
            </button>
          ) : null}
        </>
      ) : (
        <form onSubmit={submit} noValidate>
          <p className="small mut">{t.adrP}</p>
          {input('name', t.addrName, { autoComplete: 'name', maxLength: 100 })}
          {input('line1', t.addrLine1, { autoComplete: 'address-line1', maxLength: 200 })}
          {input('line2', `${t.addrLine2} ${t.optional}`, { autoComplete: 'address-line2', maxLength: 200 })}
          <div className="g2">
            {input('city', t.addrCity, { autoComplete: 'address-level2', maxLength: 80 })}
            {input('pincode', t.addrPin, { autoComplete: 'postal-code', inputMode: 'numeric', maxLength: 6 })}
          </div>
          <label className="f" htmlFor="a-stateCode">
            {t.addrState}
          </label>
          <select id="a-stateCode" value={v.stateCode} onChange={(e) => setV({ ...v, stateCode: e.target.value })} aria-invalid={Boolean(errors.stateCode)} aria-describedby={errors.stateCode ? 'ae-stateCode' : undefined}>
            <option value="">{t.select}</option>
            {INDIAN_STATES.filter(([c]) => c !== 'NRI').map(([code]) => (
              <option key={code} value={code}>
                {stateName(code)}
              </option>
            ))}
          </select>
          {err('stateCode')}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 16 }}>
            <button type="submit" className="btn sm" disabled={busy}>
              {busy ? <span className="spinner" aria-hidden /> : null} {t.adrSave}
            </button>
            {address ? (
              <button type="button" className="btn light sm" onClick={() => setEditing(false)}>
                {t.adrCancel}
              </button>
            ) : null}
          </div>
        </form>
      )}
    </section>
  );
}
