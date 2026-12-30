'use client';

import { assignTaskSchema, cancelOrderSchema, CANCEL_REASONS, createDraftSchema, holdOrderSchema, HOLD_REASONS, rejectDocumentSchema, returnTaskSchema, TASK_RETURN_REASONS } from '@naamsaathi/shared';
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
  declineReason: string | null;
  returnReason: string | null;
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
  const current = o.stages.find((s) => s.status === 'current');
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
          <StepActions o={o} current={current} call={call} reload={reload} />
          <Documents o={o} call={call} reload={reload} />
          <Drafts o={o} call={call} reload={reload} open={open} />
          <Tasks o={o} tasks={tasks.data ?? []} call={call} reload={reload} />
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
        </div>
      </div>
    </>
  );
}

const asOptions = (list: readonly string[]) => list.map((r) => [r, r] as const);

function StepActions({ o, current, call, reload }: { o: Order; current?: Order['stages'][number]; call: Call; reload: () => Promise<void> }) {
  const post = async (path: string, body?: unknown) => {
    const r = await call(`/admin/orders/${o.id}/${path}`, { method: 'POST', body });
    await reload();
    return r;
  };
  const open = ['PAYMENT_PENDING', 'IN_PROGRESS', 'ON_HOLD'].includes(o.state);
  if (!open) return null;
  return (
    <Section title="Order actions">
      {o.state === 'IN_PROGRESS' && current ? (
        <p className="row">
          <span>
            Current step: <b>{current.label.en}</b>
          </span>
          <ActionButton label="Mark this step done" run={async () => result(await post('advance', { fromStageKey: current.key }))} />
        </p>
      ) : null}
      {o.state === 'ON_HOLD' ? (
        <p className="row">
          <span>The order is on hold.</span>
          <ActionButton label="Resume work" run={async () => result(await post('resume'))} />
        </p>
      ) : null}
      {o.state === 'IN_PROGRESS' ? <HoldForm post={post} /> : null}
      <CancelForm post={post} />
      <p className="small mut">The customer gets an SMS/email for each of these. Money already paid is refunded separately (Payments).</p>
    </Section>
  );
}

type Post = (path: string, body?: unknown) => Promise<{ ok: boolean; message?: string }>;

function HoldForm({ post }: { post: Post }) {
  const f = useForm(holdOrderSchema, { reason: '' as (typeof HOLD_REASONS)[number] });
  return (
    <form
      className="inline-form"
      noValidate
      onSubmit={f.submit(async (v) => {
        const r = await post('hold', v);
        if (!r.ok) f.setError('_form', r.message ?? 'Failed');
      })}
    >
      <SelectField form={f} name="reason" label="Put on hold, reason" placeholder="Choose a reason" options={asOptions(HOLD_REASONS)} />
      <SubmitButton busy={f.busy} className="btn light sm">
        Put on hold
      </SubmitButton>
      <FormError form={f} />
    </form>
  );
}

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

function Documents({ o, call, reload }: { o: Order; call: Call; reload: () => Promise<void> }) {
  if (!o.documents.length) return null;
  const view = async (docId: string) => {
    const r = await call<{ url: string }>(`/admin/orders/${o.id}/documents/${docId}/download`);
    if (r.ok) window.open(r.data.url, '_blank', 'noopener');
    return result(r);
  };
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
                  <div className="row">
                    <ActionButton label="View" className="btn light sm" run={() => view(u.id)} />
                    {u.status === 'UNDER_REVIEW' ? (
                      <ActionButton
                        label="Verify"
                        run={async () => {
                          const r = await call(`/admin/documents/${u.id}/verify`, { method: 'POST' });
                          await reload();
                          return result(r);
                        }}
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
              {u?.status === 'UNDER_REVIEW' ? <RejectForm uploadId={u.id} what={d.label.en} call={call} reload={reload} /> : null}
            </div>
          );
        })}
      </Section>
    </section>
  );
}

function RejectForm({ uploadId, what, call, reload }: { uploadId: string; what: string; call: Call; reload: () => Promise<void> }) {
  const f = useForm(rejectDocumentSchema, { reason: '' });
  return (
    <form
      className="inline-form row-form"
      noValidate
      aria-label={`Reject ${what}`}
      onSubmit={f.submit(async (v) => {
        const r = await call(`/admin/documents/${uploadId}/reject`, { method: 'POST', body: { reason: v.reason.trim() } });
        if (!r.ok) return f.setError('_form', r.message);
        await reload();
      })}
    >
      <TextField form={f} name="reason" label="Reason to reject (the customer sees it)" placeholder="e.g. Old name is not readable" maxLength={300} />
      <SubmitButton busy={f.busy} className="btn ghost sm">
        Reject
      </SubmitButton>
      <FormError form={f} />
    </form>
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

function Drafts({ o, call, reload, open }: { o: Order; call: Call; reload: () => Promise<void>; open: boolean }) {
  if (!o.drafts.length) return null;
  const canWrite = open && o.state !== 'PAYMENT_PENDING';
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
          {canWrite && d.status !== 'APPROVED' ? <DraftForm key={d.latest?.id ?? 'new'} o={o} d={d} call={call} reload={reload} /> : null}
        </div>
      ))}
    </Section>
  );
}

const draftForm = createDraftSchema.pick({ body: true });

function DraftForm({ o, d, call, reload }: { o: Order; d: Order['drafts'][number]; call: Call; reload: () => Promise<void> }) {
  const f = useForm(draftForm, { body: d.latest?.body ?? '' });
  return (
    <form
      noValidate
      onSubmit={f.submit(async (v) => {
        const r = await call(`/admin/orders/${o.id}/drafts`, { method: 'POST', body: { kind: d.kind, body: v.body.trim() } });
        if (!r.ok) return f.setError('_form', r.message);
        await reload();
      })}
    >
      <TextAreaField
        form={f}
        name="body"
        label={d.latest ? 'New version (the customer reads and approves this)' : 'Draft text (the customer reads and approves this)'}
        hint="A line starting with “# ” prints as a centred heading; a blank line starts a new paragraph. No mobile numbers or emails."
        rows={10}
        maxLength={20_000}
      />
      <FormError form={f} />
      <div className="form-actions">
        <SubmitButton busy={f.busy} className="btn sm">
          Send to customer
        </SubmitButton>
      </div>
    </form>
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

const WORK = [
  ['DRAFT', 'Drafting and legal review'],
  ['NOTARY', 'Notary'],
  ['STAMP', 'E-stamp'],
  ['NEWS', 'Newspaper'],
] as const;

const sendForm = z.object({
  workType: z.string().min(1, 'Choose the kind of work'),
  lawyerId: z.string().min(1, 'Choose a lawyer'),
  due: z
    .string()
    .min(1, 'Choose when it is due')
    .refine((v) => Date.parse(v) > Date.now(), 'Choose a time in the future'),
  brief: assignTaskSchema.shape.brief,
});

interface LawyerPick {
  id: string;
  name: string | null;
  city: string;
  status: string;
  openTasks: number;
  payoutPerTaskPaise: number;
}

function Tasks({ o, tasks, call, reload }: { o: Order; tasks: Task[]; call: Call; reload: () => Promise<void> }) {
  const active = o.state === 'IN_PROGRESS' || o.state === 'ON_HOLD';
  return (
    <Section title="Lawyer work">
      {tasks.length ? (
        <table className="stack">
          <thead>
            <tr>
              <th scope="col">Work</th>
              <th scope="col">Lawyer</th>
              <th scope="col">Status</th>
              <th scope="col">Due</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id}>
                <td data-l="Work">
                  {t.workType} · {rupees(t.payoutPaise)}
                </td>
                <td data-l="Lawyer">
                  {t.lawyer.name} <span className="small mut">{t.lawyer.city}</span>
                </td>
                <td data-l="Status">
                  <Pill v={t.status} />
                  {t.declineReason ? <span className="small"> {t.declineReason}</span> : null}
                  {t.returnReason ? <span className="small"> returned: {t.returnReason}</span> : null}
                </td>
                <td data-l="Due">{day(t.dueAt)}</td>
                <td data-l="Actions">
                  <div className="row">
                    {t.status === 'SUBMITTED' ? (
                      <>
                        <ActionButton
                          label="Open file"
                          className="btn light sm"
                          run={async () => {
                            const r = await call<{ url: string }>(`/admin/tasks/${t.id}/result/download`);
                            if (r.ok) window.open(r.data.url, '_blank', 'noopener');
                            return result(r);
                          }}
                        />
                        <ActionButton
                          label="Approve"
                          run={async () => {
                            const r = await call(`/admin/tasks/${t.id}/approve`, { method: 'POST' });
                            await reload();
                            return result(r);
                          }}
                        />
                      </>
                    ) : null}
                    {['NEW', 'ACCEPTED', 'SUBMITTED', 'REJECTED'].includes(t.status) ? (
                      <ActionButton
                        label="Cancel"
                        confirm={{ title: `Cancel this ${t.workType.toLowerCase()} work?`, text: `${t.lawyer.name ?? 'The lawyer'} is told the work is no longer needed.`, confirmLabel: 'Yes, cancel the work', tone: 'danger' }}
                        className="btn ghost sm"
                        run={async () => {
                          const r = await call(`/admin/tasks/${t.id}/cancel`, { method: 'POST' });
                          await reload();
                          return result(r);
                        }}
                      />
                    ) : null}
                  </div>
                  {t.status === 'SUBMITTED' ? <ReturnForm taskId={t.id} call={call} reload={reload} /> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="empty">No work sent yet.</p>
      )}
      {active ? <SendWork o={o} call={call} reload={reload} /> : null}
    </Section>
  );
}

function ReturnForm({ taskId, call, reload }: { taskId: string; call: Call; reload: () => Promise<void> }) {
  const f = useForm(returnTaskSchema, { reason: '' as (typeof TASK_RETURN_REASONS)[number] });
  return (
    <form
      className="inline-form row-form"
      noValidate
      onSubmit={f.submit(async (v) => {
        const r = await call(`/admin/tasks/${taskId}/return`, { method: 'POST', body: v });
        if (!r.ok) return f.setError('_form', r.message);
        await reload();
      })}
    >
      <SelectField form={f} name="reason" label="Return to the lawyer, reason" placeholder="Choose a reason" options={asOptions(TASK_RETURN_REASONS)} />
      <SubmitButton busy={f.busy} className="btn ghost sm">
        Return
      </SubmitButton>
      <FormError form={f} />
    </form>
  );
}

const EMPTY_SEND = { workType: '', lawyerId: '', due: '', brief: '' };

function SendWork({ o, call, reload }: { o: Order; call: Call; reload: () => Promise<void> }) {
  const f = useForm(sendForm, EMPTY_SEND);
  const [lawyers, setLawyers] = useState<LawyerPick[] | null>(null);
  const [sent, setSent] = useState('');
  const workType = f.values.workType;

  // the lawyer list follows the kind of work
  useEffect(() => {
    setLawyers(null);
    if (!workType) return;
    let live = true;
    void call<{ items: LawyerPick[] }>(`/admin/lawyers?workType=${workType}&limit=50`).then((r) => {
      if (live) setLawyers(r.ok ? r.data.items.filter((l) => l.status === 'ACTIVE') : []);
    });
    return () => {
      live = false;
    };
  }, [workType, call]);

  const chosen = f.values.lawyerId;
  const stale = Boolean(chosen && lawyers && !lawyers.some((l) => l.id === chosen));
  useEffect(() => {
    if (stale) f.set('lawyerId', '');
  }, [stale, f]);

  return (
    <form
      noValidate
      onSubmit={f.submit(async (v) => {
        setSent('');
        const body = assignTaskSchema.safeParse({ lawyerId: v.lawyerId, workType: v.workType, dueAt: new Date(v.due).toISOString(), brief: v.brief.trim() });
        if (!body.success) return f.setError('_form', body.error.issues[0]?.message ?? 'Please check the form');
        const r = await call(`/admin/orders/${o.id}/tasks`, { method: 'POST', body: body.data });
        if (!r.ok) return f.setError('_form', r.message);
        f.reset(EMPTY_SEND);
        setSent('Sent. The lawyer gets an email and sees it under My cases.');
        await reload();
      })}
    >
      <h3 className="form-sub">Send work to a lawyer</h3>
      <div className="form-grid">
        <SelectField form={f} name="workType" label="Work type" placeholder="Choose…" options={WORK} />
        <SelectField
          form={f}
          name="lawyerId"
          label="Lawyer"
          placeholder={!workType ? 'Choose the work type first' : !lawyers ? 'Loading…' : lawyers.length ? 'Choose…' : 'No active lawyer for this work'}
          options={(lawyers ?? []).map((l) => [l.id, `${l.name} · ${l.city} · ${l.openTasks} open · ${rupees(l.payoutPerTaskPaise)}`] as const)}
        />
        <TextField form={f} name="due" label="Due" type="datetime-local" />
      </div>
      <TextAreaField form={f} name="brief" label="Brief" hint="What to do, with the minimum case details. Never a mobile number, email or address." rows={5} maxLength={4000} />
      <FormError form={f} />
      <div className="form-actions">
        <SubmitButton busy={f.busy} className="btn sm">
          Send case
        </SubmitButton>
      </div>
      {sent ? (
        <p className="alert ok" role="status">
          {sent}
        </p>
      ) : null}
    </form>
  );
}
