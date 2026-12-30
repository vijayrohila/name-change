'use client';

import { ADDRESS_STAGES, DOCUMENT_MIME_TYPES, MAX_DOCUMENT_BYTES, COLLECT_STAGE, type CourierInput, type DeliveryAddress } from '@naamsaathi/shared';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dictionary } from '@/lib/dictionaries';
import { formatDate, pick, rupees } from '@/lib/i18n';
import { CharCount } from '@naamsaathi/ui/char-count';
import { useConfirm } from '@naamsaathi/ui/staff/confirm';
import { useApi, useHref } from './api-context';
import { CourierCard, type CourierView } from './courier-card';
import { DeliveryCard } from './delivery-card';
import { failText, useNoticePopup } from './notice-popup';
import type { Me } from './require-login';

type Bi = { en: string; hi: string };
interface Upload { id: string; revision: number; status: string; fileName: string; rejectReason: string | null; uploadedAt: string }
interface Order {
  id: string;
  caseNo: string;
  service: { id: string; name: Bi | null };
  plan: { code: string; name: Bi } | null;
  state: string;
  price: { servicePaise: number; gstPaise: number; govtFeePaise: number | null; totalPaise: number; paidPaise: number; units: number };
  payNow: { fullPaise: number | null; advancePaise: number | null; balancePaise: number | null };
  payments: { id: string; kind: string; status: string; amountPaise: number; at: string }[];
  stages: { key: string; label: Bi; status: 'done' | 'current' | 'upcoming' }[];
  /** set once an advocate has accepted the case */
  lawyerName: string | null;
  couriers: CourierView[];
  needsAddress: boolean;
  delivery: { mode: string | null; address: DeliveryAddress } | null;
  files: { id: string; kind: string; label: Bi; at: string; until: string | null }[];
  documents: { key: string; label: Bi; hint: Bi | null; optional: boolean; status: string; uploads: Upload[] }[];
  drafts: { kind: string; label: Bi; status: string; latest: { id: string; version: number; status: string; body: string | null; changeRequest: string | null } | null }[];
  timeline: { type: string; at: string; params: Record<string, unknown> | null }[];
  createdAt: string;
}
interface Checkout { keyId: string; razorpayOrderId: string; amountPaise: number; currency: string; name: string; description: string }

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open(): void; on(ev: string, cb: () => void): void };
  }
}

/** Razorpay Checkout, loaded only when the customer pays. Allowed by the CSP ('strict-dynamic'). */
function loadRazorpay(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.async = true;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
}

const PILL: Record<string, string> = { VERIFIED: 'ok', APPROVED: 'ok', COMPLETED: 'ok', REJECTED: 'bad', CANCELLED: 'bad', UNDER_REVIEW: 'warn', AWAITING_APPROVAL: 'cor', PAYMENT_PENDING: 'cor', ON_HOLD: 'warn' };

export function OrderView({ id, t, me }: { id: string; t: Dictionary; me: Me }) {
  const apiCtx = useApi();
  const { call, lang } = apiCtx;
  const to = useHref();
  const [o, setO] = useState<Order | null>(null);
  const [invoices, setInvoices] = useState<{ id: string; invoiceNo: string; issuedAt: string; totalPaise: number }[]>([]);
  const [creditNotes, setCreditNotes] = useState<{ id: string; creditNoteNo: string; issuedAt: string; totalPaise: number }[]>([]);
  const [missing, setMissing] = useState(false);
  const setNotice = useNoticePopup(t);
  const confirm = useConfirm();
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    const [r, inv, cn] = await Promise.all([
      call<Order>(`/customer/orders/${id}`),
      call<{ id: string; invoiceNo: string; issuedAt: string; totalPaise: number }[]>(`/customer/orders/${id}/invoices`),
      call<{ id: string; creditNoteNo: string; issuedAt: string; totalPaise: number }[]>(`/customer/orders/${id}/credit-notes`),
    ]);
    if (r.ok) setO(r.data);
    else setMissing(true);
    if (inv.ok) setInvoices(inv.data);
    if (cn.ok) setCreditNotes(cn.data);
  }, [call, id]);
  useEffect(() => {
    void load();
  }, [load]);

  // ───────────── payment ─────────────

  async function pay(kind: 'FULL' | 'ADVANCE' | 'BALANCE') {
    setNotice(null);
    setBusy(kind);
    const started = await call<Checkout>(`/customer/orders/${id}/payments`, { method: 'POST', body: { kind, idempotencyKey: crypto.randomUUID() } });
    if (!started.ok) {
      setBusy('');
      return setNotice({ kind: 'bad', text: started.code === 'PAYMENTS_UNAVAILABLE' ? t.paymentsOff : t.paymentFailed });
    }
    if (!(await loadRazorpay()) || !window.Razorpay) {
      setBusy('');
      return setNotice({ kind: 'bad', text: t.paymentFailed });
    }
    // Razorpay shows its own "declined, try again" screen; ours comes only once that is closed
    let failed = false;
    const c = started.data;
    const rzp = new window.Razorpay({
      key: c.keyId,
      order_id: c.razorpayOrderId,
      amount: c.amountPaise,
      currency: c.currency,
      name: c.name,
      description: c.description,
      prefill: { contact: me.mobile ?? undefined, email: me.email ?? undefined, name: me.name ?? undefined },
      theme: { color: '#2e2a86' },
      modal: {
        ondismiss: () => {
          setBusy('');
          if (failed) setNotice({ kind: 'bad', text: t.paymentFailed });
        },
      },
      handler: async (resp: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
        const v = await call(`/customer/orders/${id}/payments/verify`, {
          method: 'POST',
          body: { razorpayOrderId: resp.razorpay_order_id, razorpayPaymentId: resp.razorpay_payment_id, razorpaySignature: resp.razorpay_signature },
        });
        setBusy('');
        if (v.ok) setNotice({ kind: 'ok', text: t.paymentDone });
        else if (v.status === 202) {
          setNotice({ kind: 'warn', text: t.paymentConfirming });
          setTimeout(() => void load(), 5000); // the webhook records it meanwhile
        } else setNotice({ kind: 'bad', text: t.paymentFailed });
        await load();
      },
    });
    rzp.on('payment.failed', () => {
      failed = true;
    });
    rzp.open();
  }

  // ───────────── documents ─────────────

  async function upload(docTypeKey: string, file: File) {
    setNotice(null);
    if (file.size > MAX_DOCUMENT_BYTES) return setNotice({ kind: 'bad', text: t.tBig });
    if (!(DOCUMENT_MIME_TYPES as readonly string[]).includes(file.type)) return setNotice({ kind: 'bad', text: t.fileType });
    setBusy(`doc:${docTypeKey}`);
    const intent = await call<{ upload: { url: string; fields: Record<string, string> }; uploadToken: string }>(`/customer/orders/${id}/documents/upload-url`, {
      method: 'POST',
      body: { docTypeKey, fileName: file.name.slice(0, 150) || 'document', mimeType: file.type, sizeBytes: file.size },
    });
    if (!intent.ok) {
      setBusy('');
      return setNotice({ kind: 'bad', text: failText(t, intent) });
    }
    // straight to private S3: the policy fields first, the file last
    const form = new FormData();
    for (const [k, v] of Object.entries(intent.data.upload.fields)) form.append(k, v);
    form.append('file', file);
    const s3 = await fetch(intent.data.upload.url, { method: 'POST', body: form }).catch(() => null);
    if (!s3 || !s3.ok) {
      setBusy('');
      return setNotice({ kind: 'bad', text: t.errorP });
    }
    const done = await call(`/customer/orders/${id}/documents`, { method: 'POST', body: { uploadToken: intent.data.uploadToken } });
    setBusy('');
    setNotice(done.ok ? { kind: 'ok', text: t.uploaded } : { kind: 'bad', text: failText(t, done) });
    await load();
  }

  async function removeDocument(docId: string, docTypeKey: string) {
    if (!(await confirm({ title: t.delAskH, text: t.delAskP, confirmLabel: t.delYes, cancelLabel: t.delKeep, tone: 'danger' }))) return;
    setBusy(`doc:${docTypeKey}`);
    const r = await call(`/customer/orders/${id}/documents/${docId}`, { method: 'DELETE' });
    setBusy('');
    setNotice(r.ok ? { kind: 'ok', text: t.docDeleted } : { kind: 'bad', text: failText(t, r) });
    await load();
  }

  /** The GST invoice PDF: fetched with the login cookie, then saved by the browser. */
  async function downloadInvoice(invoiceId: string, invoiceNo: string, kind: 'invoices' | 'credit-notes' = 'invoices') {
    const { apiBase } = apiCtx;
    const res = await fetch(`${apiBase}/api/customer/${kind}/${invoiceId}/pdf`, { credentials: 'include', cache: 'no-store' });
    if (!res.ok) return setNotice({ kind: 'bad', text: t.errorP });
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = `${invoiceNo.replace(/\//g, '-')}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  }

  /** A draft as a PDF (marked "not approved" until the customer approves it). */
  async function downloadDraft(draftId: string, kind: string, version: number) {
    const { apiBase } = apiCtx;
    const res = await fetch(`${apiBase}/api/customer/orders/${id}/drafts/${draftId}/pdf`, { credentials: 'include', cache: 'no-store' });
    if (!res.ok) return setNotice({ kind: 'bad', text: t.errorP });
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = `${o?.caseNo ?? 'draft'}-${kind}-v${version}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  async function download(docId: string, what: 'documents' | 'files' = 'documents') {
    const r = await call<{ url: string }>(`/customer/orders/${id}/${what}/${docId}/download`);
    if (r.ok) window.location.assign(r.data.url);
    else setNotice({ kind: 'bad', text: failText(t, r) });
  }

  async function saveAddress(a: DeliveryAddress) {
    const r = await call(`/customer/orders/${id}/delivery`, { method: 'POST', body: a });
    setNotice(r.ok ? { kind: 'ok', text: t.adrSaved } : { kind: 'bad', text: failText(t, r) });
    if (r.ok) await load();
    return r;
  }

  // ───────────── courier ─────────────

  async function saveCourier(c: CourierInput) {
    const r = await call(`/customer/orders/${id}/courier`, { method: 'POST', body: c });
    setNotice(r.ok ? { kind: 'ok', text: t.curSaved } : { kind: 'bad', text: failText(t, r) });
    if (r.ok) await load();
    return r;
  }

  async function gotCourier(courierId: string) {
    if (!(await confirm({ title: t.curGotAsk, text: t.curGotAskP, confirmLabel: t.curGotYes, cancelLabel: t.curGotNo, tone: 'question' }))) return;
    const r = await call(`/customer/orders/${id}/courier/${courierId}/received`, { method: 'POST' });
    if (!r.ok) setNotice({ kind: 'bad', text: failText(t, r) });
    await load();
  }

  // ───────────── drafts ─────────────

  async function approve(draftId: string) {
    setBusy(`draft:${draftId}`);
    const r = await call(`/customer/orders/${id}/drafts/${draftId}/approve`, { method: 'POST' });
    setBusy('');
    if (!r.ok) setNotice({ kind: 'bad', text: failText(t, r) });
    await load();
  }

  async function requestChanges(draftId: string, message: string) {
    setBusy(`draft:${draftId}`);
    const r = await call(`/customer/orders/${id}/drafts/${draftId}/request-changes`, { method: 'POST', body: { message } });
    setBusy('');
    setNotice(r.ok ? { kind: 'ok', text: t.changeSent } : { kind: 'bad', text: failText(t, r) });
    await load();
  }

  async function cancel() {
    const yes = await confirm({ title: t.cancelAskH, text: t.cancelAskP, confirmLabel: t.cancelYes, cancelLabel: t.cancelKeep, tone: 'danger' });
    if (!yes) return;
    const r = await call(`/customer/orders/${id}/cancel`, { method: 'POST' });
    if (!r.ok) setNotice({ kind: 'bad', text: failText(t, r) });
    await load();
  }

  if (missing) {
    return (
      <div className="card" style={{ padding: 24 }}>
        <h1>{t.notFoundH}</h1>
        <Link href={to('/my-orders')}>{t.myOrders}</Link>
      </div>
    );
  }
  if (!o) {
    return (
      <p role="status">
        <span className="spinner" aria-hidden /> {t.loading}
      </p>
    );
  }

  const open = ['PAYMENT_PENDING', 'IN_PROGRESS', 'ON_HOLD'].includes(o.state);
  const stateLabel = (t.stateLabels as Record<string, string>)[o.state] ?? o.state;

  return (
    <div>
      <nav className="crumb" aria-label="Breadcrumb">
        <Link href={to('/my-orders')}>← {t.myOrders}</Link>
      </nav>
      <div className="vhead">
        <div>
          <h1 style={{ marginBottom: 4 }}>
            {pick(o.service.name, lang)} · {o.caseNo}
          </h1>
          <span className={`pill ${PILL[o.state] ?? ''}`}>{stateLabel}</span>{' '}
          <span className="small mut">
            {t.orderedOn} {formatDate(o.createdAt, lang)}
          </span>
          {o.lawyerName ? (
            <p className="case-lawyer">
              <span className="av" aria-hidden>
                {o.lawyerName.trim().charAt(0).toUpperCase()}
              </span>
              <span>
                <small>{t.yourAdvocate}</small>
                <b>{o.lawyerName}</b>
              </span>
            </p>
          ) : null}
        </div>
      </div>

      <ol className="trk" style={{ '--n': o.stages.length } as React.CSSProperties} aria-label={t.stepsH}>
        {o.stages.map((s, i) => (
          <li key={s.key} className={s.status === 'done' ? 'd' : s.status === 'current' ? 'c' : undefined} aria-current={s.status === 'current' ? 'step' : undefined}>
            <span aria-hidden>{s.status === 'done' ? '✓' : i + 1}</span>
            {pick(s.label, lang)}
          </li>
        ))}
      </ol>

      <div className="dash" style={{ marginTop: 24 }}>
        <div className="stack-sm">
          {o.payNow.fullPaise || o.payNow.advancePaise || o.payNow.balancePaise ? (
            <section className="next" aria-labelledby="pay-h">
              <div>
                <h2 id="pay-h" style={{ fontSize: 24 }}>
                  {o.payNow.balancePaise ? t.bal : t.payToStart}
                </h2>
                <p>{t.secure}</p>
              </div>
              <div className="acts">
                {o.payNow.fullPaise ? (
                  <button type="button" className="btn light" disabled={Boolean(busy)} onClick={() => pay('FULL')}>
                    {t.payFullBtn} · {rupees(o.payNow.fullPaise, lang)}
                  </button>
                ) : null}
                {o.payNow.advancePaise ? (
                  <button type="button" className="btn light" disabled={Boolean(busy)} onClick={() => pay('ADVANCE')}>
                    {t.payAdvanceBtn} · {rupees(o.payNow.advancePaise, lang)}
                  </button>
                ) : null}
                {o.payNow.balancePaise ? (
                  <button type="button" className="btn light" disabled={Boolean(busy)} onClick={() => pay('BALANCE')}>
                    {t.payBalanceBtn} · {rupees(o.payNow.balancePaise, lang)}
                  </button>
                ) : null}
              </div>
            </section>
          ) : null}

          <CourierCard t={t} couriers={o.couriers} canSend={open && o.state !== 'PAYMENT_PENDING' && o.stages.find((s) => s.status === 'current')?.key === COLLECT_STAGE} save={saveCourier} received={gotCourier} />

          {o.files.length ? (
            <section className="card" style={{ padding: 24 }} aria-labelledby="files-h">
              <h2 id="files-h" style={{ fontSize: 24 }}>
                {t.filesH}
              </h2>
              <p className="small mut">
                {t.filesP}
                {o.files[0]!.until ? ` ${t.filesUntil}: ${formatDate(o.files[0]!.until, lang)}.` : ''}
              </p>
              {o.files.map((f) => (
                <div className="doc" key={f.id} style={{ gridTemplateColumns: 'auto minmax(0,1fr) auto' }}>
                  <span className="di" aria-hidden>
                    📄
                  </span>
                  <div>
                    <b>{pick(f.label, lang)}</b>
                    <small>{formatDate(f.at, lang)}</small>
                  </div>
                  <button type="button" className="btn sm" aria-label={`${t.fileDl}: ${pick(f.label, lang)}`} onClick={() => download(f.id, 'files')}>
                    {t.fileDl}
                  </button>
                </div>
              ))}
            </section>
          ) : null}

          {o.needsAddress && (o.state !== 'PAYMENT_PENDING' || o.delivery) ? (
            <DeliveryCard
              key={JSON.stringify(o.delivery?.address ?? null)}
              t={t}
              address={o.delivery?.address ?? null}
              open={open}
              urgent={ADDRESS_STAGES.includes(o.stages.find((s) => s.status === 'current')?.key ?? '')}
              save={saveAddress}
            />
          ) : null}

          {o.documents.length ? (
            <section className="card" style={{ padding: 24 }} aria-labelledby="docs-h">
              <h2 id="docs-h" style={{ fontSize: 24 }}>
                {t.docsH}
              </h2>
              <p className="small mut">{t.docsHint}</p>
              {o.documents.map((d) => {
                const last = d.uploads[0];
                const canUpload = open && d.status !== 'VERIFIED';
                return (
                  <div className="doc" key={d.key}>
                    <span className="di" aria-hidden>
                      📄
                    </span>
                    <div>
                      <b>{pick(d.label, lang)}</b> {d.optional ? <span className="mut small">{t.optional}</span> : null}
                      {d.hint ? <small>{pick(d.hint, lang)}</small> : null}
                      {last?.status === 'REJECTED' && last.rejectReason ? (
                        <small className="err">
                          {t.reasonLabel}: {last.rejectReason}
                        </small>
                      ) : null}
                      {last ? (
                        <small>
                          <button type="button" className="lnk" onClick={() => download(last.id)}>
                            {last.fileName}
                          </button>
                          {canUpload ? (
                            <>
                              {' · '}
                              <button type="button" className="lnk" disabled={Boolean(busy)} aria-label={`${t.delDoc}: ${pick(d.label, lang)}`} onClick={() => removeDocument(last.id, d.key)}>
                                {t.delDoc}
                              </button>
                            </>
                          ) : null}
                        </small>
                      ) : null}
                    </div>
                    <span className={`pill ${PILL[d.status] ?? ''}`}>{(t.docStatus as Record<string, string>)[d.status] ?? d.status}</span>
                    {canUpload ? (
                      <label className="btn sm up">
                        {busy === `doc:${d.key}` ? <span className="spinner" aria-hidden /> : null}
                        {last ? t.replace : t.upload}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,application/pdf"
                          disabled={Boolean(busy)}
                          aria-label={`${last ? t.replace : t.upload}: ${pick(d.label, lang)}`}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) void upload(d.key, f);
                          }}
                        />
                      </label>
                    ) : (
                      <span />
                    )}
                  </div>
                );
              })}
            </section>
          ) : null}

          {o.drafts.length ? (
            <section className="card" style={{ padding: 24 }} aria-labelledby="drafts-h">
              <h2 id="drafts-h" style={{ fontSize: 24 }}>
                {t.draftsH}
              </h2>
              {o.drafts.map((d) => (
                <DraftBox key={d.kind} d={d} t={t} lang={lang} busy={busy} canAct={o.state === 'IN_PROGRESS'} onApprove={approve} onChanges={requestChanges} onPdf={downloadDraft} />
              ))}
            </section>
          ) : null}

          <section className="card" style={{ padding: 24 }} aria-labelledby="act-h">
            <h2 id="act-h" style={{ fontSize: 24 }}>
              {t.actH}
            </h2>
            <ul className="log">
              {[...o.timeline].reverse().map((e, i) => (
                <li key={`${e.at}-${i}`}>
                  {(t.timelineTypes as Record<string, string>)[e.type] ?? e.type}
                  <time dateTime={e.at}>{formatDate(e.at, lang)}</time>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <aside className="card sum" style={{ padding: 24 }} aria-labelledby="pay-sum-h">
          <h2 id="pay-sum-h" style={{ fontSize: 24 }}>
            {t.payH}
          </h2>
          <div className="price-row">
            <span>{t.fee}</span>
            <span>{rupees(o.price.servicePaise, lang)}</span>
          </div>
          <div className="price-row">
            <span>{t.gst}</span>
            <span>{rupees(o.price.gstPaise, lang)}</span>
          </div>
          {o.price.govtFeePaise !== null ? (
            <div className="price-row">
              <span>{t.govtFeeNote}</span>
              <span>{rupees(o.price.govtFeePaise, lang)}</span>
            </div>
          ) : null}
          <div className="tot">
            <span>{t.total}</span>
            <span>{rupees(o.price.totalPaise, lang)}</span>
          </div>
          <div className="price-row">
            <span>{t.paidL}</span>
            <span>{rupees(o.price.paidPaise, lang)}</span>
          </div>
          {invoices.length ? (
            <div style={{ marginTop: 14 }}>
              {invoices.map((inv) => (
                <p key={inv.id} className="price-row">
                  <button type="button" className="lnk" onClick={() => downloadInvoice(inv.id, inv.invoiceNo)}>
                    {t.inv} {inv.invoiceNo}
                  </button>
                  <span>{rupees(inv.totalPaise, lang)}</span>
                </p>
              ))}
              {creditNotes.map((cn) => (
                <p key={cn.id} className="price-row">
                  <button type="button" className="lnk" onClick={() => downloadInvoice(cn.id, cn.creditNoteNo, 'credit-notes')}>
                    {t.creditNote} {cn.creditNoteNo}
                  </button>
                  <span>−{rupees(cn.totalPaise, lang)}</span>
                </p>
              ))}
            </div>
          ) : null}
          {o.state === 'PAYMENT_PENDING' && o.price.paidPaise === 0 ? (
            <button type="button" className="btn ghost sm" style={{ marginTop: 16 }} onClick={cancel}>
              {t.cancelOrder}
            </button>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

function DraftBox({
  d,
  t,
  lang,
  busy,
  canAct,
  onApprove,
  onChanges,
  onPdf,
}: {
  d: Order['drafts'][number];
  t: Dictionary;
  lang: 'en' | 'hi';
  busy: string;
  canAct: boolean;
  onApprove: (id: string) => Promise<void>;
  onChanges: (id: string, message: string) => Promise<void>;
  onPdf: (id: string, kind: string, version: number) => Promise<void>;
}) {
  const [read, setRead] = useState(false);
  const [msg, setMsg] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const l = d.latest;
  const waiting = l?.status === 'AWAITING_APPROVAL' && canAct;
  return (
    <div style={{ borderTop: '1px solid var(--line)', paddingTop: 14, marginTop: 14 }}>
      <h3>
        {pick(d.label, lang)} <span className={`pill ${PILL[d.status] ?? ''}`}>{(t.draftStatus as Record<string, string>)[d.status] ?? d.status}</span>
      </h3>
      {!l ? <p className="mut">{t.draftWait}</p> : null}
      {l?.body ? <pre className="draft">{l.body}</pre> : null}
      {l?.body ? (
        <button type="button" className="lnk small" onClick={() => onPdf(l.id, d.kind, l.version)}>
          {t.draftPdf}
        </button>
      ) : null}
      {l?.changeRequest ? (
        <p className="small mut">
          {t.reqChange}: {l.changeRequest}
        </p>
      ) : null}
      {waiting ? (
        <>
          <label className="chk">
            <input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} />
            <span>{t.approveConfirm}</span>
          </label>
          <button type="button" className="btn" style={{ marginTop: 10 }} disabled={!read || Boolean(busy)} onClick={() => onApprove(l.id)}>
            {t.approveDB}
          </button>
          <label className="f" htmlFor={`chg-${d.kind}`}>
            {t.orChange}
          </label>
          <textarea id={`chg-${d.kind}`} ref={ref} placeholder={t.chgPh} value={msg} maxLength={1000} onChange={(e) => setMsg(e.target.value)} />
          <CharCount value={msg} max={1000} left={t.charsLeft} />
          <button type="button" className="btn light sm" style={{ marginTop: 8 }} disabled={msg.trim().length < 3 || Boolean(busy)} onClick={() => onChanges(l.id, msg.trim())}>
            {t.sendChg}
          </button>
        </>
      ) : null}
    </div>
  );
}
