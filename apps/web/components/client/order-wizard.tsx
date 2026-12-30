'use client';

import {
  buildFormValidator,
  computePrice,
  deliveryAddressSchema,
  INDIAN_STATES,
  PriceError,
  type FormField,
} from '@naamsaathi/shared';
import { CharCount } from '@naamsaathi/ui/char-count';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import type { ServiceDetail } from '@/lib/catalogue';
import type { Dictionary } from '@/lib/dictionaries';
import { pick, rupees } from '@/lib/i18n';
import { useApi, useHref } from './api-context';
import { LoginForm } from './login-form';
import { EMAIL_CHALLENGE_KEY } from './email-confirm';
import { useMe } from './require-login';

type Answers = Record<string, string | string[]>;
type Errors = Record<string, string>;
/** the same limits as deliveryAddressSchema */
const ADDRESS_MAX = { name: 100, line1: 200, line2: 200, city: 80, stateCode: 5, pincode: 6 };
const EMPTY_ADDRESS = { name: '', line1: '', line2: '', city: '', stateCode: '', pincode: '' };

/** Converts form strings to the types the shared validator expects (numbers for number fields). */
function typedAnswers(fields: FormField[], a: Answers) {
  const out: Record<string, string | number | string[]> = {};
  for (const f of fields) {
    const v = a[f.key];
    if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    out[f.key] = f.type === 'number' ? Number(String(v).replace(/[,\s]/g, '')) : v;
  }
  return out;
}

export function OrderWizard({ service, t, initialPlan, initialState = null, initialCase = null }: { service: ServiceDetail; t: Dictionary; initialPlan: string | null; initialState?: string | null; initialCase?: string | null }) {
  const { call, lang } = useApi();
  const to = useHref();
  const router = useRouter();
  const { me, reload } = useMe();

  const [step, setStep] = useState(0);
  // from a guide's "Start" button (?case=marriage); only a case type this service has is used
  const [caseType, setCaseType] = useState(service.caseTypes.some((c) => c.key === initialCase) ? initialCase! : '');
  // from a state page link (?state=MH); only a code that is in the list is used
  const [stateCode, setStateCode] = useState(INDIAN_STATES.some((x) => x[0] === initialState && x[0] !== 'NRI') ? initialState! : '');
  const [plan, setPlan] = useState(service.plans.find((p) => p.code === initialPlan)?.code ?? service.plans[1]?.code ?? service.plans[0]?.code ?? '');
  const [answers, setAnswers] = useState<Answers>({});
  const [delivery, setDelivery] = useState(EMPTY_ADDRESS);
  const [guardian, setGuardian] = useState(false);
  const [profile, setProfile] = useState({ name: '', email: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  const ct = service.caseTypes.find((c) => c.key === caseType);
  const validator = useMemo(() => buildFormValidator(service.fields), [service.fields]);
  const steps = [t.lCase, t.yourDetails, t.yourOrder];

  const price = useMemo(() => {
    const unit = service.plans.find((p) => p.code === plan)?.pricePaise ?? service.basePricePaise;
    try {
      return computePrice({ unitPricePaise: unit, gstBps: service.gstBps, rules: service.pricingRules, answers: typedAnswers(service.fields, answers) as never });
    } catch (e) {
      if (e instanceof PriceError) return null;
      throw e;
    }
  }, [service, plan, answers]);

  // ───────────── step checks (same rules as the API) ─────────────

  function checkStep(n: number): boolean {
    const e: Errors = {};
    if (n === 0) {
      if (service.caseTypes.length && !caseType) e['caseType'] = t.eType;
      if (!stateCode) e['stateCode'] = t.eState;
    }
    if (n === 1) {
      const r = validator.safeParse(typedAnswers(service.fields, answers));
      if (!r.success) {
        for (const i of r.error.issues) {
          const k = String(i.path[0] ?? '_');
          const f = service.fields.find((x) => x.key === k);
          e[k] ??= i.code === 'invalid_type' ? t.required : f?.type === 'name' ? (i.message === 'Must be different' ? t.eSame : t.eLetters) : i.message;
        }
      }
      if (service.needsDelivery) {
        const d = deliveryAddressSchema.safeParse({ ...delivery, line2: delivery.line2 || undefined });
        if (!d.success) for (const i of d.error.issues) e[`d.${String(i.path[0])}`] ??= i.code === 'invalid_type' || i.code === 'too_small' ? t.required : i.message;
      }
      if (ct?.guardianConsent && !guardian) e['guardian'] = t.eGuard;
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  const next = () => {
    if (checkStep(step)) {
      setStep(step + 1);
      window.scrollTo({ top: 0 });
    }
  };

  async function placeOrder() {
    setFormError('');
    if (me === 'anon' || me === null) return;
    if (!me.name && profile.name.trim().length < 2) return setErrors({ pName: t.required });
    setBusy(true);
    if (!me.name || (!me.email && profile.email && profile.email !== me.pendingEmail)) {
      const body = { ...(profile.name && { name: profile.name }), ...(profile.email && { email: profile.email }) };
      let p = await call<{ emailVerification?: { challengeId: string } }>('/customer/me', { method: 'PATCH', body });
      // too many codes asked for: save the name and go on (the email can be confirmed later)
      if (!p.ok && p.status === 429 && profile.name) p = await call('/customer/me', { method: 'PATCH', body: { name: profile.name } });
      if (!p.ok) {
        setBusy(false);
        return setErrors({ pEmail: t.eEm });
      }
      // the code is on its way: My orders asks for it
      if (p.data.emailVerification) sessionStorage.setItem(EMAIL_CHALLENGE_KEY, p.data.emailVerification.challengeId);
    }
    const r = await call<{ id: string }>('/customer/orders', {
      method: 'POST',
      body: {
        serviceId: service.id,
        ...(plan && { planCode: plan }),
        ...(caseType && { caseType }),
        stateCode,
        answers: typedAnswers(service.fields, answers),
        ...(service.needsDelivery && { delivery: { ...delivery, line2: delivery.line2 || undefined } }),
        ...(ct?.guardianConsent && { guardianConsent: true }),
      },
    });
    setBusy(false);
    if (r.ok) return router.push(to(`/my-orders/${r.data.id}`));
    if (r.code === 'CONSENT_REQUIRED') return setFormError(t.eCons);
    if (r.status === 429) return setFormError(t.tooMany);
    setFormError(r.fields ? t.fixFields : t.errorP);
  }

  // ───────────── pieces ─────────────

  const err = (k: string) =>
    errors[k] ? (
      <p className="err" id={`e-${k}`} role="alert">
        {errors[k]}
      </p>
    ) : null;

  const fieldInput = (f: FormField) => {
    const id = `f-${f.key}`;
    const v = answers[f.key];
    const set = (val: string | string[]) => setAnswers({ ...answers, [f.key]: val });
    const common = { id, 'aria-invalid': Boolean(errors[f.key]), 'aria-describedby': errors[f.key] ? `e-${f.key}` : undefined };
    if (f.type === 'select') {
      return (
        <select {...common} value={(v as string) ?? ''} onChange={(e) => set(e.target.value)}>
          <option value="">{t.select}</option>
          {f.options!.map((o) => (
            <option key={o.value} value={o.value}>
              {pick(o.label, lang)}
            </option>
          ))}
        </select>
      );
    }
    if (f.type === 'multiselect') {
      const list = (v as string[]) ?? [];
      return (
        <div role="group" aria-labelledby={`${id}-l`} className="opts">
          {f.options!.map((o) => (
            <label key={o.value} className="chk">
              <input type="checkbox" checked={list.includes(o.value)} onChange={(e) => set(e.target.checked ? [...list, o.value] : list.filter((x) => x !== o.value))} />
              <span>{pick(o.label, lang)}</span>
            </label>
          ))}
        </div>
      );
    }
    if (f.type === 'textarea') {
      return (
        <>
          <textarea {...common} maxLength={f.max ?? 2000} value={(v as string) ?? ''} onChange={(e) => set(e.target.value)} />
          <CharCount value={(v as string) ?? ''} max={f.max ?? 2000} left={t.charsLeft} />
        </>
      );
    }
    return (
      <input
        {...common}
        type="text"
        inputMode={f.type === 'number' ? 'numeric' : undefined}
        autoComplete="off"
        maxLength={f.type === 'name' ? 80 : f.type === 'number' ? 13 : (f.max ?? 200)}
        value={(v as string) ?? ''}
        onChange={(e) => set(e.target.value)}
      />
    );
  };

  const gazettePreview = () => {
    const o = String(answers['oldName'] ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
    const n = String(answers['newName'] ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
    if (!('oldName' in Object.fromEntries(service.fields.map((f) => [f.key, 1])))) return null;
    return (
      <div className="gz" aria-live="polite">
        <b>{t.gzHow}</b>
        <p style={{ margin: '6px 0 0' }}>{o && n ? `I, ${o}, have changed my name and shall hereafter be known as ${n}.` : '…'}</p>
      </div>
    );
  };

  const addr = (k: keyof typeof EMPTY_ADDRESS, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className={errors[`d.${k}`] ? 'field-err' : undefined}>
      <label className="f" htmlFor={`d-${k}`}>
        {label}
      </label>
      <input id={`d-${k}`} type="text" maxLength={ADDRESS_MAX[k]} value={delivery[k]} onChange={(e) => setDelivery({ ...delivery, [k]: e.target.value })} aria-invalid={Boolean(errors[`d.${k}`])} {...extra} />
      {err(`d.${k}`)}
    </div>
  );

  // ───────────── render ─────────────

  return (
    <div className="wz">
      <div className="card" style={{ padding: 24 }}>
        <p className="small mut" aria-live="polite">
          {t.step} {step + 1} {t.of} {steps.length}: <b>{steps[step]}</b>
        </p>
        <div className="prog" aria-hidden>
          {steps.map((s, i) => (
            <span key={s} className={i <= step ? 'd' : undefined} />
          ))}
        </div>

        {step === 0 && (
          <div>
            {service.caseTypes.length ? (
              <fieldset style={{ border: 0, padding: 0, margin: 0 }} aria-describedby={errors['caseType'] ? 'e-caseType' : undefined}>
                <legend className="f" style={{ fontWeight: 700 }}>
                  {t.lCase}
                </legend>
                <div className="opts">
                  {service.caseTypes.map((c) => (
                    <button type="button" key={c.key} className="opt" aria-pressed={caseType === c.key} onClick={() => setCaseType(c.key)}>
                      <span>
                        <b>{pick(c.label, lang)}</b>
                        {c.hint ? <small>{pick(c.hint, lang)}</small> : null}
                      </span>
                    </button>
                  ))}
                </div>
                {err('caseType')}
              </fieldset>
            ) : null}

            <label className="f" htmlFor="state">
              {t.stLbl}
            </label>
            <select id="state" value={stateCode} onChange={(e) => setStateCode(e.target.value)} aria-invalid={Boolean(errors['stateCode'])}>
              <option value="">{t.select}</option>
              {INDIAN_STATES.map(([code, en, hi]) => (
                <option key={code} value={code}>
                  {lang === 'hi' ? hi : en}
                </option>
              ))}
            </select>
            {err('stateCode')}

            {service.plans.length ? (
              <fieldset style={{ border: 0, padding: 0, margin: '16px 0 0' }}>
                <legend className="f" style={{ fontWeight: 700 }}>
                  {t.lPlan}
                </legend>
                <div className="opts">
                  {service.plans.map((p) => (
                    <button type="button" key={p.code} className="opt" aria-pressed={plan === p.code} onClick={() => setPlan(p.code)}>
                      <span>
                        <b>
                          {pick(p.name, lang)} · {rupees(p.pricePaise, lang)}
                        </b>
                        <small>{pick(p.timeline, lang)}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </fieldset>
            ) : null}
          </div>
        )}

        {step === 1 && (
          <div>
            {service.fields.some((f) => f.type === 'name') ? <p className="mut small">{t.nmIntro}</p> : null}
            {service.fields.map((f) => (
              <div key={f.key} className={errors[f.key] ? 'field-err' : undefined}>
                <label className="f" htmlFor={`f-${f.key}`} id={`f-${f.key}-l`}>
                  {pick(f.label, lang)} {f.optional ? <span className="mut">{t.optional}</span> : null}
                </label>
                {fieldInput(f)}
                {f.hint ? <p className="small mut">{pick(f.hint, lang)}</p> : null}
                {err(f.key)}
              </div>
            ))}
            {gazettePreview()}

            {service.needsDelivery ? (
              <fieldset style={{ border: 0, padding: 0, margin: '20px 0 0' }}>
                <legend className="f" style={{ fontWeight: 700 }}>
                  {t.deliveryH}
                </legend>
                {addr('name', t.addrName, { autoComplete: 'name' })}
                {addr('line1', t.addrLine1, { autoComplete: 'address-line1' })}
                {addr('line2', `${t.addrLine2} ${t.optional}`, { autoComplete: 'address-line2' })}
                <div className="g2">
                  {addr('city', t.addrCity, { autoComplete: 'address-level2' })}
                  {addr('pincode', t.addrPin, { autoComplete: 'postal-code', inputMode: 'numeric', maxLength: 6 })}
                </div>
                <label className="f" htmlFor="d-stateCode">
                  {t.addrState}
                </label>
                <select id="d-stateCode" value={delivery.stateCode} onChange={(e) => setDelivery({ ...delivery, stateCode: e.target.value })}>
                  <option value="">{t.select}</option>
                  {INDIAN_STATES.filter(([c]) => c !== 'NRI').map(([code, en, hi]) => (
                    <option key={code} value={code}>
                      {lang === 'hi' ? hi : en}
                    </option>
                  ))}
                </select>
                {err('d.stateCode')}
              </fieldset>
            ) : null}

            {ct?.guardianConsent ? (
              <label className="chk">
                <input type="checkbox" checked={guardian} onChange={(e) => setGuardian(e.target.checked)} aria-describedby={errors['guardian'] ? 'e-guardian' : undefined} />
                <span>{t.guardianLabel}</span>
              </label>
            ) : null}
            {err('guardian')}
          </div>
        )}

        {step === 2 && (
          <div>
            {me === null ? <span className="spinner" aria-hidden /> : null}
            {me === 'anon' ? (
              <>
                <h3>{t.loginToOrder}</h3>
                <LoginForm t={t} onDone={() => void reload()} />
              </>
            ) : null}
            {me && me !== 'anon' ? (
              <>
                {!me.name || !me.email ? (
                  <>
                    {!me.name ? (
                      <>
                        <label className="f" htmlFor="p-name">
                          {t.fullName}
                        </label>
                        <input id="p-name" maxLength={100} type="text" autoComplete="name" value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} />
                        {err('pName')}
                      </>
                    ) : null}
                    {!me.email ? (
                      <>
                        <label className="f" htmlFor="p-email">
                          {t.emailL} <span className="mut">{t.optional}</span>
                        </label>
                        <input id="p-email" maxLength={254} type="email" autoComplete="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} />
                        {err('pEmail')}
                      </>
                    ) : null}
                  </>
                ) : null}
                <p className="small mut" style={{ marginTop: 12 }}>
                  {t.draftNote}
                </p>
                <p className="small mut">
                  {t.agreeA}{' '}
                  <a href={to('/terms')} target="_blank" rel="noopener">
                    {t.agreeT}
                  </a>{' '}
                  {t.agreeAnd}{' '}
                  <a href={to('/refund-policy')} target="_blank" rel="noopener">
                    {t.agreeR}
                  </a>
                  {t.agreeZ}
                </p>
                <button type="button" className="btn" style={{ width: '100%', marginTop: 8 }} disabled={busy || !price} onClick={placeOrder}>
                  {busy ? <span className="spinner" aria-hidden /> : null} {t.placeOrder}
                </button>
              </>
            ) : null}
            {formError ? (
              <p className="err" role="alert">
                {formError}
              </p>
            ) : null}
          </div>
        )}

        <div className="navb">
          {step > 0 ? (
            <button type="button" className="btn light" onClick={() => setStep(step - 1)}>
              {t.back}
            </button>
          ) : (
            <span />
          )}
          {step < 2 ? (
            <button type="button" className="btn" onClick={next}>
              {t.cont}
            </button>
          ) : null}
        </div>
      </div>

      <aside className="card sum" style={{ padding: 24 }} aria-live="polite" aria-label={t.yourOrder}>
        <h2 style={{ fontSize: 24 }}>{t.yourOrder}</h2>
        <dl>
          <dt>{t.lSvc}</dt>
          <dd>{pick(service.name, lang)}</dd>
          {ct ? (
            <>
              <dt>{t.lCase}</dt>
              <dd>{pick(ct.label, lang)}</dd>
            </>
          ) : null}
          {plan ? (
            <>
              <dt>{t.lPlan}</dt>
              <dd>{pick(service.plans.find((p) => p.code === plan)?.name, lang)}</dd>
            </>
          ) : null}
        </dl>
        {price ? (
          <div style={{ marginTop: 14 }}>
            <div className="price-row">
              <span>
                {t.fee}
                {price.units > 1 ? ` × ${price.units}` : ''}
              </span>
              <span>{rupees(price.servicePaise, lang)}</span>
            </div>
            <div className="price-row">
              <span>{t.gst}</span>
              <span>{rupees(price.gstPaise, lang)}</span>
            </div>
            {price.govtFeePaise !== null ? (
              <div className="price-row">
                <span>{t.govtFeeNote}</span>
                <span>{rupees(price.govtFeePaise, lang)}</span>
              </div>
            ) : null}
            <div className="tot">
              <span>{t.total}</span>
              <span>{rupees(price.totalPaise, lang)}</span>
            </div>
            {service.pricingRules?.govtFeeNote ? <p className="small mut">{pick(service.pricingRules.govtFeeNote, lang)}</p> : null}
          </div>
        ) : null}
      </aside>
    </div>
  );
}
