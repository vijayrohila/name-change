'use client';

import { assignTaskSchema, cancelOrderSchema, CANCEL_REASONS } from '@naamsaathi/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { z } from 'zod';
import { ActionButton, day, ErrorNote, FilterSelect, FormError, Loading, Pill, rupees, rupeesToPaise, rupeeText, Section, SelectField, SubmitButton, TextAreaField, TextField, useConfirm, useForm, when, BackLink } from '@/components/ui';
import { API_BASE, downloadFile, useApi, useLoad, type Call } from '@/lib/api';

type Bi = { en: string; hi: string };
interface Order {
  id: string;
  caseNo: string;
  service: { id: string; name: Bi | null };
  plan: { code: string; name: Bi } | null;
  state: string;
  caseType: string | null;
  stateCode: string;
  answers: Record<string, unknown>;
  delivery: { mode: string; address: Record<string, string> } | null;
  price: { units: number; servicePaise: number; gstPaise: number; govtFeePaise: number | null; govtFeeNote: Bi | null; totalPaise: number; paidPaise: number };
  payments: { id: string; kind: string; status: string; amountPaise: number; refundedPaise: number; method: string | null; appliedToOrder?: boolean; at: string }[];
  stages: { key: string; label: Bi; status: string }[];
  files: { id: string; kind: string; label: Bi; at: string }[];
  couriers: { id: string; direction: 'FROM_CUSTOMER' | 'TO_CUSTOMER'; carrier: string; carrierName: string; trackingNo: string | null; trackUrl: string | null; sentOn: string; by: string; receivedAt: string | null }[];
  documents: { key: string; label: Bi; optional: boolean; status: string; uploads: { id: string; revision: number; status: string; fileName: string; rejectReason: string | null; uploadedAt: string }[] }[];
  drafts: { kind: string; label: Bi; status: string; latest: { id: string; version: number; status: string; body: string | null; changeRequest: string | null } | null }[];
  timeline: { type: string; fromStage: string | null; toStage: string | null; params: Record<string, unknown> | null; actorRole?: string | null; at: string }[];
  customer: { id: string; name: string | null; mobile: string | null; email: string | null; language: string };
  createdAt: string;
}
interface Task {
  id: string;
  workType: string;
  status: string;
  dueAt: string;
  payoutPaise: number;
  costs: string | null;
  declineReason: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  lawyer: { id: string; name: string | null; city: string };
}

const result = (r: { ok: boolean; message?: string }) => ({ ok: r.ok, message: 'message' in r ? r.message : undefined });

export default function OrderPage() {
  return (
    <Suspense fallback={<Loading />}>
      <OrderScreen />
    </Suspense>
  );
}

function OrderScreen() {
  const id = useSearchParams()?.get('id') ?? '';
  const valid = /^[0-9a-f-]{36}$/i.test(id);
  const { call } = useApi();
  const order = useLoad<Order>(valid ? `/admin/orders/${id}` : null);
  const tasks = useLoad<Task[]>(valid ? `/admin/orders/${id}/tasks` : null);
  const invoices = useLoad<{ id: string; invoiceNo: string; issuedAt: string; totalPaise: number }[]>(valid ? `/admin/orders/${id}/invoices` : null);
  const creditNotes = useLoad<{ id: string; creditNoteNo: string; issuedAt: string; totalPaise: number }[]>(valid ? `/admin/orders/${id}/credit-notes` : null);
  const reload = async () => {
    await Promise.all([order.reload(), tasks.reload(), invoices.reload(), creditNotes.reload()]);
  };

  if (!valid) return <ErrorNote text="No order selected." />;
  if (order.error) return <ErrorNote text={order.error} />;
  const o = order.data;
  if (!o) return <Loading />;
  const withLawyer = (tasks.data ?? []).some((t) => t.status === 'NEW' || t.status === 'ACCEPTED');
  const open = ['PAYMENT_PENDING', 'IN_PROGRESS', 'ON_HOLD'].includes(o.state);

  return (
    <>
      <BackLink href="/orders/" label="Orders" />
      <div className="panel-h">
        <h1 style={{ margin: 0 }}>
          {o.caseNo} · {o.service.name?.en ?? o.service.id} {o.plan ? `(${o.plan.name.en})` : ''}
        </h1>
        <Pill v={o.state} />
      </div>
      <p className="mut">
        Ordered {when(o.createdAt)} · state {o.stateCode}
        {o.caseType ? ` · case type ${o.caseType}` : ''}
      </p>

      <ol className="trk" style={{ '--n': o.stages.length } as React.CSSProperties} aria-label="Steps">
        {o.stages.map((s, i) => (
          <li key={s.key} className={s.status === 'done' ? 'd' : s.status === 'current' ? 'c' : undefined}>
            <span aria-hidden>{s.status === 'done' ? '✓' : i + 1}</span>
            {s.label.en}
          </li>
        ))}
      </ol>

      <div className="grid2" style={{ marginTop: 20 }}>
        <div>
          <CaseLawyer o={o} tasks={tasks.data ?? []} call={call} reload={reload} />
          <Documents o={o} call={call} />
          <Drafts o={o} />
          <Files o={o} call={call} />
          <Couriers o={o} />
          <Section title="Timeline">
            <ul className="log">
              {[...o.timeline].reverse().map((e, i) => (
                <li key={`${e.at}-${i}`}>
                  <b>{e.type.replace(/_/g, ' ').toLowerCase()}</b>
                  {e.fromStage || e.toStage ? ` ${e.fromStage ?? ''} → ${e.toStage ?? ''}` : ''}
                  {e.params && Object.keys(e.params).length ? <span className="mono small"> {JSON.stringify(e.params)}</span> : null}
                  <time dateTime={e.at}>
                    {when(e.at)}
                    {e.actorRole ? ` · ${e.actorRole.toLowerCase()}` : ' · system'}
                  </time>
                </li>
              ))}
            </ul>
          </Section>
        </div>

        <div>
          <Section title="Customer">
            <dl className="kv">
              <dt>Name</dt>
              <dd>{o.customer.name ?? '–'}</dd>
              <dt>Mobile</dt>
              <dd>{o.customer.mobile ?? '–'}</dd>
              <dt>Email</dt>
              <dd>{o.customer.email ?? '–'}</dd>
              <dt>Language</dt>
              <dd>{o.customer.language}</dd>
            </dl>
            <p className="small mut">Viewing this order is recorded in the audit log.</p>
          </Section>
          <Section title="Answers">
            <dl className="kv">
              {Object.entries(o.answers).map(([k, v]) => (
                <div key={k} style={{ display: 'contents' }}>
                  <dt className="mono">{k}</dt>
                  <dd>{Array.isArray(v) ? v.join(', ') : String(v)}</dd>
                </div>
              ))}
            </dl>
            {o.delivery ? (
              <>
                <h3 style={{ marginTop: 14 }}>Delivery ({o.delivery.mode.toLowerCase()})</h3>
                <p>{Object.values(o.delivery.address).filter(Boolean).join(', ')}</p>
              </>
            ) : null}
          </Section>
          <Payments
            o={o}
            call={call}
            reload={reload}
            invoices={[...(invoices.data ?? []).map((x) => ({ id: x.id, no: x.invoiceNo, totalPaise: x.totalPaise, kind: 'invoices' as const })), ...(creditNotes.data ?? []).map((x) => ({ id: x.id, no: x.creditNoteNo, totalPaise: -x.totalPaise, kind: 'credit-notes' as const }))]}
          />
          {open && !withLawyer ? <CancelOrder o={o} call={call} reload={reload} /> : null}
        </div>
      </div>
    </>
  );
}

const asOptions = (list: readonly string[]) => list.map((r) => [r, r] as const);

/** The admin cancels only while nobody has the case; otherwise its lawyer does. */
function CancelOrder({ o, call, reload }: { o: Order; call: Call; reload: () => Promise<void> }) {
  return (
    <Section title="Cancel the order">
      <CancelForm
        post={async (path, body) => {
          const r = await call(`/admin/orders/${o.id}/${path}`, { method: 'POST', body });
          await reload();
          return r;
        }}
      />
    </Section>
  );
}

type Post = (path: string, body?: unknown) => Promise<{ ok: boolean; message?: string }>;

function CancelForm({ post }: { post: Post }) {
  const f = useForm(cancelOrderSchema, { reason: '' as (typeof CANCEL_REASONS)[number] });
  const confirm = useConfirm();
  return (
    <form
      className="inline-form"
      noValidate
      onSubmit={f.submit(async (v) => {
        const ok = await confirm({
          title: 'Cancel this order?',
          text: 'The customer gets an SMS/email. Money already paid is not refunded by this: refund it under Payments.',
          confirmLabel: 'Yes, cancel the order',
          cancelLabel: 'Keep the order',
          tone: 'danger',
        });
        if (!ok) return;
        const r = await post('cancel', v);
        if (!r.ok) f.setError('_form', r.message ?? 'Failed');
      })}
    >
      <SelectField form={f} name="reason" label="Cancel, reason" placeholder="Choose a reason" options={asOptions(CANCEL_REASONS)} />
      <SubmitButton busy={f.busy} className="btn ghost sm">
        Cancel order
      </SubmitButton>
      <FormError form={f} />
    </form>
  );
}

/** To look at only: the case's lawyer checks them. Opening one is recorded in the audit log. */
function Documents({ o, call }: { o: Order; call: Call }) {
  if (!o.documents.length) return null;
  return (
    <section id="documents">
      <Section title="Documents">
        {o.documents.map((d) => {
          const u = d.uploads[0];
          return (
            <div className="doc-block" key={d.key}>
              <div className="doc" style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
                <div>
                  <b>{d.label.en}</b> {d.optional ? <span className="mut small">(optional)</span> : null} <Pill v={d.status} />
                  {u ? (
                    <small>
                      {u.fileName} · upload {u.revision} · {when(u.uploadedAt)}
                      {u.rejectReason ? ` · rejected: ${u.rejectReason}` : ''}
                    </small>
                  ) : (
                    <small>Not uploaded yet</small>
                  )}
                </div>
                {u ? (
                  <ActionButton
                    label="View"
                    className="btn light sm"
                    run={async () => {
                      const r = await call<{ url: string }>(`/admin/orders/${o.id}/documents/${u.id}/download`);
                      if (r.ok) window.open(r.data.url, '_blank', 'noopener');
                      return result(r);
                    }}
                  />
                ) : null}
              </div>
            </div>
          );
        })}
      </Section>
    </section>
  );
}

/** Papers on their way, as the lawyer or the customer entered them. */
function Couriers({ o }: { o: Order }) {
  if (!o.couriers.length) return null;
  return (
    <Section title="Courier">
      <ul className="log">
        {o.couriers.map((c) => (
          <li key={c.id}>
            <b>{c.direction === 'TO_CUSTOMER' ? 'To the customer' : 'From the customer'}</b> <Pill v={c.receivedAt ? 'RECEIVED' : 'ON_THE_WAY'} />
            <br />
            {c.carrierName} {c.trackingNo ? '· ' : ''}
            {c.trackUrl ? (
              <a className="mono" href={c.trackUrl} target="_blank" rel="noopener noreferrer">
                {c.trackingNo}
              </a>
            ) : (
              <span className="mono">{c.trackingNo}</span>
            )}
            <time dateTime={c.sentOn}>
              {c.trackingNo ? 'Sent' : 'Given'} {day(c.sentOn)}
              {c.receivedAt && c.trackingNo ? ` · received ${when(c.receivedAt)}` : ''}
            </time>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** What the lawyer made for the customer (the customer downloads the same files). */
function Files({ o, call }: { o: Order; call: Call }) {
  return (
    <Section title="Finished documents">
      {o.files.map((f) => (
        <div className="doc-block" key={f.id}>
          <div className="doc" style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
            <div>
              <b>{f.label.en}</b>
              <small>{when(f.at)}</small>
            </div>
            <ActionButton
              label="Open"
              className="btn light sm"
              run={async () => {
                const r = await call<{ url: string }>(`/admin/orders/${o.id}/files/${f.id}/download`);
                if (r.ok) window.open(r.data.url, '_blank', 'noopener');
                return result(r);
              }}
            />
          </div>
        </div>
      ))}
      {!o.files.length ? <p className="empty">The lawyer has not uploaded any yet.</p> : null}
    </Section>
  );
}

/** Paper choice for printing a draft: plain A4, or room at the top of page 1 for the e-stamp. */
const PAPER = [
  ['0', 'Plain A4'],
  ['110', 'E-stamp paper: leave the top 110 mm empty'],
  ['150', 'E-stamp paper: leave the top 150 mm empty'],
] as const;

function PrintDraft({ path, fileName, id }: { path: string; fileName: string; id: string }) {
  const [space, setSpace] = useState('0');
  return (
    <div className="inline-form" style={{ marginTop: 8 }}>
      <FilterSelect id={`pp-${id}`} label="Print on" value={space} onChange={setSpace} options={PAPER} />
      <ActionButton
        label="Download PDF"
        run={async () => {
          const ok = await downloadFile(`${path}${space !== '0' ? `?topSpaceMm=${space}` : ''}`, fileName);
          return { ok, message: ok ? undefined : 'Could not create the PDF.' };
        }}
      />
    </div>
  );
}

function Drafts({ o }: { o: Order }) {
  if (!o.drafts.length) return null;
  return (
    <Section title="Drafts">
      {o.drafts.map((d) => (
        <div key={d.kind} className="block-sep">
          <h3>
            {d.label.en} <Pill v={d.status} /> {d.latest ? <span className="small mut">version {d.latest.version}</span> : null}
          </h3>
          {d.latest?.body ? <pre className="draft">{d.latest.body}</pre> : null}
          {d.latest?.body ? (
            <PrintDraft id={d.latest.id} path={`/admin/orders/${o.id}/drafts/${d.latest.id}/pdf`} fileName={`${o.caseNo}-${d.kind}-v${d.latest.version}.pdf`} />
          ) : null}
          {d.latest?.changeRequest ? <p className="alert warn">Customer asked: {d.latest.changeRequest}</p> : null}
        </div>
      ))}
    </Section>
  );
}

function Payments({ o, call, reload, invoices }: { o: Order; call: Call; reload: () => Promise<void>; invoices: { id: string; no: string; totalPaise: number; kind: 'invoices' | 'credit-notes' }[] }) {
  return (
    <Section title="Payments">
      <dl className="kv">
        <dt>Our fee</dt>
        <dd>{rupees(o.price.servicePaise)}</dd>
        <dt>GST</dt>
        <dd>{rupees(o.price.gstPaise)}</dd>
        {o.price.govtFeePaise !== null ? (
          <>
            <dt>Govt fee</dt>
            <dd>{rupees(o.price.govtFeePaise)}</dd>
          </>
        ) : null}
        <dt>Total</dt>
        <dd>{rupees(o.price.totalPaise)}</dd>
        <dt>Paid</dt>
        <dd>{rupees(o.price.paidPaise)}</dd>
      </dl>
      {invoices.map((inv) => (
        <p key={inv.id} className="row" style={{ marginTop: 8 }}>
          <span className="mono">{inv.no}</span> {rupees(inv.totalPaise)}
          <ActionButton
            label={inv.kind === 'invoices' ? 'GST invoice' : 'Credit note'}
            className="btn light sm"
            run={async () => {
              // fetched with the login cookie; opening it is recorded in the audit log
              const res = await fetch(`${API_BASE}/api/admin/${inv.kind}/${inv.id}/pdf`, { credentials: 'include', cache: 'no-store' });
              if (!res.ok) return { ok: false, message: 'Could not open the invoice.' };
              window.open(URL.createObjectURL(await res.blob()), '_blank', 'noopener');
              return { ok: true };
            }}
          />
        </p>
      ))}
      {o.payments.map((p) => {
        const left = p.amountPaise - p.refundedPaise;
        const refundable = (p.status === 'CAPTURED' || p.status === 'PARTIALLY_REFUNDED') && left > 0;
        return (
          <div key={p.id} className="block-sep">
            <p className="row">
              <b>{p.kind.toLowerCase()}</b> {rupees(p.amountPaise)} <Pill v={p.status} />
              {p.refundedPaise ? <span className="small">refunded {rupees(p.refundedPaise)}</span> : null}
              {p.appliedToOrder === false && p.status === 'CAPTURED' ? <span className="pill bad">extra payment: refund it</span> : null}
            </p>
            <p className="small mut">
              {when(p.at)} {p.method ? `· ${p.method}` : ''}
            </p>
            {refundable ? <RefundForm key={`${p.id}-${left}`} paymentId={p.id} left={left} call={call} reload={reload} /> : null}
          </div>
        );
      })}
    </Section>
  );
}

function RefundForm({ paymentId, left, call, reload }: { paymentId: string; left: number; call: Call; reload: () => Promise<void> }) {
  const schema = useState(() =>
    z.object({
      amount: rupeeText({ min: 100, max: left }),
      reason: z.string().trim().min(3, 'Write the reason (at least 3 characters)').max(300, 'At most 300 characters'),
    }),
  )[0];
  const f = useForm(schema, { amount: (left / 100).toFixed(2), reason: '' });
  const confirm = useConfirm();
  return (
    <form
      noValidate
      onSubmit={f.submit(async (v) => {
        const paise = rupeesToPaise(v.amount);
        const ok = await confirm({
          title: `Refund ${rupees(paise)}?`,
          text: 'The money goes back through Razorpay and the customer gets a credit note. This cannot be undone.',
          confirmLabel: 'Yes, refund',
          tone: 'danger',
        });
        if (!ok) return;
        const r = await call(`/admin/payments/${paymentId}/refund`, { method: 'POST', body: { amountPaise: paise, reason: v.reason.trim() } });
        if (!r.ok) return f.setError('_form', r.message);
        await reload();
      })}
    >
      <div className="form-grid">
        <TextField form={f} name="amount" label="Refund (₹)" inputMode="decimal" hint={`Up to ${rupees(left)}`} />
        <TextField form={f} name="reason" label="Reason (printed on the credit note)" placeholder="e.g. Order cancelled before work started" maxLength={300} />
      </div>
      <FormError form={f} />
      <div className="form-actions">
        <SubmitButton busy={f.busy} className="btn ghost sm">
          Refund
        </SubmitButton>
      </div>
    </form>
  );
}

const sendForm = z.object({
  lawyerId: z.string().min(1, 'Choose a lawyer'),
  due: z
    .string()
    .min(1, 'Choose when it is due')
    .refine((v) => Date.parse(v) > Date.now(), 'Choose a time in the future'),
  fee: rupeeText({ min: 0, max: 10_000_000 }),
  costs: z.string().min(1, 'Choose who pays the costs'),
  note: z.string(),
});

interface LawyerPick {
  id: string;
  name: string | null;
  city: string;
  workTypes: string[];
  openTasks: number;
  payoutPerTaskPaise: number;
}

const TASK_TEXT: Record<string, string> = {
  NEW: 'Waiting for the lawyer to accept',
  ACCEPTED: 'The lawyer is working on it',
  DECLINED: 'Declined',
  SUBMITTED: 'Order closed: fee to approve',
  APPROVED: 'Fee approved',
  CANCELLED: 'Taken back, no fee',
};

/** Who handles the order. One lawyer from start to end; the admin gives it, takes it back, approves the fee. */
function CaseLawyer({ o, tasks, call, reload }: { o: Order; tasks: Task[]; call: Call; reload: () => Promise<void> }) {
  const now = tasks.find((t) => ['NEW', 'ACCEPTED', 'SUBMITTED', 'APPROVED'].includes(t.status));
  const past = tasks.filter((t) => t !== now);
  const canGive = ['IN_PROGRESS', 'ON_HOLD'].includes(o.state) && !now;
  const post = (path: string) => async () => {
    const r = await call(`/admin/tasks/${path}`, { method: 'POST' });
    await reload();
    return result(r);
  };
  return (
    <Section title="Lawyer">
      {now ? (
        <>
          <p>
            <b>{now.lawyer.name}</b> <span className="mut">{now.lawyer.city}</span>
          </p>
          <dl className="kv">
            <dt>Status</dt>
            <dd>{TASK_TEXT[now.status] ?? now.status}</dd>
            <dt>Due</dt>
            <dd className={now.status !== 'APPROVED' && now.status !== 'SUBMITTED' && new Date(now.dueAt).getTime() < Date.now() ? 'late' : undefined}>{day(now.dueAt)}</dd>
            <dt>Fee</dt>
            <dd>{rupees(now.payoutPaise)}</dd>
            <dt>Costs</dt>
            <dd>{now.costs === 'INCLUDED' ? 'Included in the fee' : now.costs === 'SEPARATE' ? 'Paid back against receipts' : 'Not agreed'}</dd>
          </dl>
          <div className="row" style={{ marginTop: 12 }}>
            {now.status === 'SUBMITTED' ? (
              <>
                <ActionButton label={`Approve ${rupees(now.payoutPaise)}`} run={post(`${now.id}/approve`)} />
                <ActionButton
                  label="No fee"
                  className="btn ghost sm"
                  confirm={{ title: 'Pay no fee for this case?', text: `${now.lawyer.name ?? 'The lawyer'} gets nothing for it and is told by email. This cannot be undone.`, confirmLabel: 'Yes, no fee', tone: 'danger' }}
                  run={post(`${now.id}/cancel`)}
                />
              </>
            ) : null}
            {now.status === 'NEW' || now.status === 'ACCEPTED' ? (
              <ActionButton
                label="Take the case back"
                className="btn ghost sm"
                confirm={{ title: 'Take this case back?', text: `${now.lawyer.name ?? 'The lawyer'} loses access at once, is told by email and gets no fee. You can then give the order to another lawyer.`, confirmLabel: 'Yes, take it back', tone: 'danger' }}
                run={post(`${now.id}/cancel`)}
              />
            ) : null}
          </div>
          {now.status === 'ACCEPTED' ? <p className="small mut">The lawyer checks the documents, writes the drafts and moves the steps. You refund money and approve the fee.</p> : null}
        </>
      ) : null}
      {canGive ? <GiveCase o={o} call={call} reload={reload} /> : null}
      {!now && !canGive ? <p className="empty">{o.state === 'PAYMENT_PENDING' ? 'The order can go to a lawyer once the customer has paid.' : 'No lawyer worked on this order.'}</p> : null}
      {past.length ? (
        <ul className="log">
          {past.map((t) => (
            <li key={t.id}>
              {t.lawyer.name}: {TASK_TEXT[t.status] ?? t.status}
              {t.declineReason ? ` (${t.declineReason.replace(/_/g, ' ').toLowerCase()})` : ''}
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  );
}

const EMPTY_SEND = { lawyerId: '', due: '', fee: '', costs: '', note: '' };

function GiveCase({ o, call, reload }: { o: Order; call: Call; reload: () => Promise<void> }) {
  const f = useForm(sendForm, EMPTY_SEND);
  const lawyers = useLoad<{ items: LawyerPick[] }>('/admin/lawyers?status=ACTIVE&limit=200');
  const list = lawyers.data?.items;
  const chosen = f.values.lawyerId;

  // the fee starts at the chosen lawyer's usual one
  useEffect(() => {
    const l = list?.find((x) => x.id === chosen);
    if (l) f.set('fee', String(l.payoutPerTaskPaise / 100));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when another lawyer is chosen
  }, [chosen, list]);

  return (
    <form
      noValidate
      onSubmit={f.submit(async (v) => {
        const body = assignTaskSchema.safeParse({ lawyerId: v.lawyerId, dueAt: new Date(v.due).toISOString(), payoutPaise: rupeesToPaise(v.fee), costs: v.costs, ...(v.note.trim() && { note: v.note.trim() }) });
        if (!body.success) return f.setError(body.error.issues[0]?.path[0] === 'note' ? 'note' : '_form', body.error.issues[0]?.message ?? 'Please check the form');
        const r = await call(`/admin/orders/${o.id}/tasks`, { method: 'POST', body: body.data });
        if (!r.ok) return f.setError('_form', r.message);
        await reload();
      })}
    >
      <p className="mut">Choose who handles this order. They do all the work on it, from checking documents to the last step.</p>
      <SelectField
        form={f}
        name="lawyerId"
        label="Lawyer"
        placeholder={!list ? 'Loading…' : list.length ? 'Choose…' : 'No active lawyer: add one under Lawyers'}
        options={(list ?? []).map((l) => [l.id, `${l.name} · ${l.city} · ${l.openTasks} open · ${l.workTypes.join(', ').toLowerCase()}`] as const)}
      />
      <div className="form-grid">
        <TextField form={f} name="due" label="Due" type="datetime-local" />
        <TextField form={f} name="fee" label="Fee for the case (₹)" inputMode="decimal" />
      </div>
      <SelectField
        form={f}
        name="costs"
        label="Notary, stamp paper, newspaper, Gazette fee and courier costs"
        placeholder="Choose…"
        options={[
          ['INCLUDED', 'Included in the fee: the lawyer pays them'],
          ['SEPARATE', 'Not included: we pay them back against receipts'],
        ]}
      />
      <TextAreaField form={f} name="note" label="Note for the lawyer (optional)" hint="Never a mobile number, email or address." rows={3} maxLength={2000} />
      <FormError form={f} />
      <div className="form-actions">
        <SubmitButton busy={f.busy} className="btn sm">
          Give the case
        </SubmitButton>
      </div>
    </form>
  );
}
