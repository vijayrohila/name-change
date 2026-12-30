'use client';

import { mobileSchema, otpCodeSchema, PRIVACY_NOTICE_VERSION } from '@naamsaathi/shared';
import { useEffect, useState } from 'react';
import type { Dictionary } from '@/lib/dictionaries';
import { useApi, useHref } from './api-context';

type Step = 'mobile' | 'code' | 'consent';
type Channel = 'SMS' | 'WHATSAPP';

/**
 * Mobile OTP login. A new number is asked for DPDP consent after the code is right (the code is
 * not used up until then). Boxes are never pre-ticked; marketing is a separate, optional box.
 */
export function LoginForm({ t, onDone }: { t: Dictionary; onDone: (r: { isNewAccount: boolean }) => void }) {
  const { call, lang } = useApi();
  const to = useHref();
  const [step, setStep] = useState<Step>('mobile');
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [wait, setWait] = useState(0);
  /** how the last code went, and the other way it can be sent (null: only one is set up) */
  const [sent, setSent] = useState<{ channel: Channel; other: Channel | null } | null>(null);
  const [processing, setProcessing] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  const failure = (code: string | null, status: number) =>
    status === 429 ? t.tooMany : code === 'NOTICE_OUTDATED' ? t.noticeChanged : status === 400 || status === 401 ? t.wrongCode : t.errorP;

  /** no channel: the API picks (WhatsApp when it is set up, else SMS) */
  async function sendCode(e?: React.FormEvent, channel?: Channel) {
    e?.preventDefault();
    setError('');
    const m = mobileSchema.safeParse(mobile);
    if (!m.success) return setError(t.eMob);
    setBusy(true);
    const r = await call<{ challengeId: string; resendAfterSeconds: number; channel: Channel; otherChannel: Channel | null }>('/auth/customer/otp', { method: 'POST', body: { mobile: m.data, ...(channel && { channel }) } });
    setBusy(false);
    if (!r.ok) return setError(r.status === 429 ? t.tooMany : r.status === 400 ? t.eMob : t.errorP);
    setChallengeId(r.data.challengeId);
    setWait(r.data.resendAfterSeconds ?? 30);
    setSent({ channel: r.data.channel, other: r.data.otherChannel });
    setCode('');
    setStep('code');
  }

  async function verify(e?: React.FormEvent, withConsent = false) {
    e?.preventDefault();
    setError('');
    if (!otpCodeSchema.safeParse(code).success) return setError(t.eCode);
    if (withConsent && !processing) return setError(t.eCons);
    setBusy(true);
    const r = await call<{ isNewAccount: boolean }>('/auth/customer/verify', {
      method: 'POST',
      body: {
        challengeId,
        mobile: mobileSchema.parse(mobile),
        code,
        ...(withConsent && { consent: { processing: true, marketing, language: lang === 'hi' ? 'HI' : 'EN', noticeVersion: PRIVACY_NOTICE_VERSION } }),
      },
    });
    setBusy(false);
    if (r.ok) return onDone(r.data);
    if (r.code === 'CONSENT_REQUIRED') return setStep('consent');
    setError(failure(r.code, r.status));
  }

  return (
    <div>
      {step === 'mobile' && (
        <form onSubmit={sendCode} noValidate>
          <p className="mut">{t.lgIntro}</p>
          <label className="f" htmlFor="mobile">
            {t.mob}
          </label>
          <input id="mobile" type="tel" maxLength={17} inputMode="numeric" autoComplete="tel-national" placeholder={t.mobPh} value={mobile} onChange={(e) => setMobile(e.target.value)} aria-invalid={Boolean(error)} aria-describedby={error ? 'login-err' : undefined} />
          <button className="btn" type="submit" disabled={busy} style={{ marginTop: 16, width: '100%' }}>
            {busy ? <span className="spinner" aria-hidden /> : null} {t.send}
          </button>
        </form>
      )}

      {step === 'code' && (
        <form onSubmit={verify} noValidate>
          <p className="mut">
            {t.codeSentTo} +91 {mobileSchema.parse(mobile).slice(3)} {sent?.channel === 'WHATSAPP' ? t.viaWA : t.viaSMS} ·{' '}
            <button type="button" className="lnk" onClick={() => setStep('mobile')}>
              {t.changeMobile}
            </button>
          </p>
          <label className="f" htmlFor="code">
            {t.code}
          </label>
          <input id="code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder={t.codePh} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} aria-invalid={Boolean(error)} aria-describedby={error ? 'login-err' : undefined} />
          <button className="btn" type="submit" disabled={busy} style={{ marginTop: 16, width: '100%' }}>
            {t.verifyB}
          </button>
          <p className="small mut" style={{ marginTop: 12 }}>
            {wait > 0 ? (
              `${t.waitResend} ${wait} ${t.seconds}`
            ) : (
              <>
                <button type="button" className="lnk" disabled={busy} onClick={() => sendCode(undefined, sent?.channel)}>
                  {t.resend}
                </button>
                {sent?.other ? (
                  <>
                    {' · '}
                    <button type="button" className="lnk" disabled={busy} onClick={() => sendCode(undefined, sent.other!)}>
                      {sent.other === 'SMS' ? t.useSMS : t.useWA}
                    </button>
                  </>
                ) : null}
              </>
            )}
          </p>
        </form>
      )}

      {step === 'consent' && (
        <form onSubmit={(e) => verify(e, true)} noValidate>
          <h3>{t.newAccountH}</h3>
          <p className="mut">{t.newAccountP}</p>
          <div className="cons">
            <div className="consh">
              <b>{t.cnH}</b>
            </div>
            <p className="small">{t.cnSum}</p>
            <a href={to('/privacy')} target="_blank" rel="noopener">
              {t.cnRead}
            </a>
            <label className="chk">
              <input type="checkbox" checked={processing} onChange={(e) => setProcessing(e.target.checked)} required />
              <span>{t.cn1}</span>
            </label>
            <label className="chk">
              <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />
              <span>
                {t.cn2} {t.optional}
              </span>
            </label>
          </div>
          <button className="btn" type="submit" disabled={busy} style={{ marginTop: 16, width: '100%' }}>
            {t.createAccount}
          </button>
        </form>
      )}

      {error ? (
        <p className="err" id="login-err" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
