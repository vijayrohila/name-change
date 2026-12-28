'use client';

import { CANCEL_REASONS, containsContactDetails, HOLD_REASONS, TASK_RETURN_REASONS } from '@naamsaathi/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { ActionButton, day, ErrorNote, Loading, Pill, rupees, Section, when } from '@/components/ui';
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

function StepActions({ o, current, call, reload }: { o: Order; current?: Order['stages'][number]; call: Call; reload: () => Promise<void> }) {
  const [hold, setHold] = useState<string>(HOLD_REASONS[0]);
  const [cancel, setCancel] = useState<string>(CANCEL_REASONS[0]);
  const post = async (path: string, body?: unknown) => {
    const r = await call(`/admin/orders/${o.id}/${path}`, { method: 'POST', body });
    await reload();
    return result(r);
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
          <ActionButton label="Mark this step done" run={() => post('advance', { fromStageKey: current.key })} />
        </p>
      ) : null}
      <div className="inline-form">
        {o.state === 'IN_PROGRESS' ? (
          <>
            <div>
              <label htmlFor="hold">Put on hold, reason</label>
              <select id="hold" value={hold} onChange={(e) => setHold(e.target.value)}>
                {HOLD_REASONS.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </div>
            <ActionButton label="Hold" className="btn light sm" run={() => post('hold', { reason: hold })} />
          </>
        ) : null}
        {o.state === 'ON_HOLD' ? <ActionButton label="Resume work" run={() => post('resume')} /> : null}
        <div>
          <label htmlFor="cancel">Cancel, reason</label>
          <select id="cancel" value={cancel} onChange={(e) => setCancel(e.target.value)}>
            {CANCEL_REASONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </div>
        <ActionButton label="Cancel order" confirm="Click again to cancel" className="btn ghost sm" run={() => post('cancel', { reason: cancel })} />
      </div>
      <p className="small mut">The customer gets an SMS/email for each of these. Money already paid is refunded separately (Payments).</p>
    </Section>
  );
}

function Documents({ o, call, reload }: { o: Order; call: Call; reload: () => Promise<void> }) {
  const [reasons, setReasons] = useState<Record<string, string>>({});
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
            <div className="doc" key={d.key} style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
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
                    <>
                      <ActionButton
                        label="Verify"
                        run={async () => {
                          const r = await call(`/admin/documents/${u.id}/verify`, { method: 'POST' });
                          await reload();
                          return result(r);
                        }}
                      />
                      <input
                        aria-label={`Reason to reject ${d.label.en}`}
                        placeholder="Reason the customer will see"
                        value={reasons[u.id] ?? ''}
                        onChange={(e) => setReasons({ ...reasons, [u.id]: e.target.value })}
                        style={{ width: 240 }}
                      />
                      <ActionButton
                        label="Reject"
                        className="btn ghost sm"
                        disabled={(reasons[u.id] ?? '').trim().length < 3}
                        run={async () => {
                          const r = await call(`/admin/documents/${u.id}/reject`, { method: 'POST', body: { reason: (reasons[u.id] ?? '').trim() } });
                          await reload();
                          return result(r);
                        }}
                      />
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </Section>
    </section>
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
      <div>
        <label htmlFor={`pp-${id}`}>Print on</label>
        <select id={`pp-${id}`} value={space} onChange={(e) => setSpace(e.target.value)}>
          {PAPER.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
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
  const [text, setText] = useState<Record<string, string>>({});
  if (!o.drafts.length) return null;
  const canWrite = open && o.state !== 'PAYMENT_PENDING';
  return (
    <Section title="Drafts">
      {o.drafts.map((d) => (
        <div key={d.kind} style={{ borderTop: '1px solid var(--line)', paddingTop: 12, marginTop: 12 }}>
          <h3>
            {d.label.en} <Pill v={d.status} /> {d.latest ? <span className="small mut">version {d.latest.version}</span> : null}
          </h3>
          {d.latest?.body ? <pre className="draft">{d.latest.body}</pre> : null}
          {d.latest?.body ? (
            <PrintDraft
              id={d.latest.id}
              path={`/admin/orders/${o.id}/drafts/${d.latest.id}/pdf`}
              fileName={`${o.caseNo}-${d.kind}-v${d.latest.version}.pdf`}
            />
          ) : null}
          {d.latest?.changeRequest ? (
            <p className="alert warn">
              Customer asked: {d.latest.changeRequest}
            </p>
          ) : null}
          {canWrite && d.status !== 'APPROVED' ? (
            <>
              <label className="f" htmlFor={`d-${d.kind}`}>
                {d.latest ? 'New version' : 'Draft text'} (the customer reads and approves this). A line starting with “# ” prints as a centred heading; a blank line starts a new paragraph.
              </label>
              <textarea id={`d-${d.kind}`} rows={8} value={text[d.kind] ?? d.latest?.body ?? ''} onChange={(e) => setText({ ...text, [d.kind]: e.target.value })} />
              <ActionButton
                label="Send to customer"
                disabled={(text[d.kind] ?? '').trim().length < 20}
                run={async () => {
                  const r = await call(`/admin/orders/${o.id}/drafts`, { method: 'POST', body: { kind: d.kind, body: (text[d.kind] ?? '').trim() } });
                  if (r.ok) setText({ ...text, [d.kind]: '' });
                  await reload();
                  return result(r);
                }}
              />
            </>
          ) : null}
        </div>
      ))}
    </Section>
  );
}

function Payments({ o, call, reload, invoices }: { o: Order; call: Call; reload: () => Promise<void>; invoices: { id: string; no: string; totalPaise: number; kind: 'invoices' | 'credit-notes' }[] }) {
  const [amount, setAmount] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<Record<string, string>>({});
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
          <div key={p.id} style={{ borderTop: '1px solid var(--line)', marginTop: 12, paddingTop: 10 }}>
            <p className="row">
              <b>{p.kind.toLowerCase()}</b> {rupees(p.amountPaise)} <Pill v={p.status} />
              {p.refundedPaise ? <span className="small">refunded {rupees(p.refundedPaise)}</span> : null}
              {p.appliedToOrder === false && p.status === 'CAPTURED' ? <span className="pill bad">extra payment: refund it</span> : null}
            </p>
            <p className="small mut">
              {when(p.at)} {p.method ? `· ${p.method}` : ''}
            </p>
            {refundable ? (
              <div className="inline-form">
                <div>
                  <label htmlFor={`a-${p.id}`}>Refund ₹</label>
                  <input id={`a-${p.id}`} inputMode="decimal" placeholder={(left / 100).toFixed(2)} value={amount[p.id] ?? ''} onChange={(e) => setAmount({ ...amount, [p.id]: e.target.value })} />
                </div>
                <div>
                  <label htmlFor={`r-${p.id}`}>Reason (printed on the customer&apos;s credit note)</label>
                  <input id={`r-${p.id}`} maxLength={300} placeholder="e.g. Order cancelled before work started" value={reason[p.id] ?? ''} onChange={(e) => setReason({ ...reason, [p.id]: e.target.value })} />
                </div>
                <ActionButton
                  label="Refund"
                  confirm="Click again to refund"
                  className="btn ghost sm"
                  run={async () => {
                    const paise = Math.round(Number(amount[p.id] || (left / 100).toFixed(2)) * 100);
                    if (!Number.isInteger(paise) || paise < 100) return { ok: false, message: 'Enter an amount of at least ₹1.' };
                    const r = await call(`/admin/payments/${p.id}/refund`, { method: 'POST', body: { amountPaise: paise, reason: (reason[p.id] ?? '').trim() } });
                    await reload();
                    return result(r);
                  }}
                />
              </div>
            ) : null}
          </div>
        );
      })}
    </Section>
  );
}

function Tasks({ o, tasks, call, reload }: { o: Order; tasks: Task[]; call: Call; reload: () => Promise<void> }) {
  const [workType, setWorkType] = useState('NOTARY');
  const [lawyers, setLawyers] = useState<{ id: string; name: string | null; city: string; openTasks: number; payoutPerTaskPaise: number }[] | null>(null);
  const [lawyerId, setLawyerId] = useState('');
  const [due, setDue] = useState('');
  const [brief, setBrief] = useState('');
  const [ret, setRet] = useState<string>(TASK_RETURN_REASONS[0]);
  const active = o.state === 'IN_PROGRESS' || o.state === 'ON_HOLD';

  async function pickType(t: string) {
    setWorkType(t);
    setLawyerId('');
    const r = await call<{ items: { id: string; name: string | null; city: string; status: string; openTasks: number; payoutPerTaskPaise: number }[] }>(`/admin/lawyers?workType=${t}&limit=50`);
    setLawyers(r.ok ? r.data.items.filter((l) => l.status === 'ACTIVE') : []);
  }

  const hasContact = containsContactDetails(brief);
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
                        <select aria-label="Return reason" value={ret} onChange={(e) => setRet(e.target.value)}>
                          {TASK_RETURN_REASONS.map((r) => (
                            <option key={r}>{r}</option>
                          ))}
                        </select>
                        <ActionButton
                          label="Return"
                          className="btn ghost sm"
                          run={async () => {
                            const r = await call(`/admin/tasks/${t.id}/return`, { method: 'POST', body: { reason: ret } });
                            await reload();
                            return result(r);
                          }}
                        />
                      </>
                    ) : null}
                    {['NEW', 'ACCEPTED', 'SUBMITTED', 'REJECTED'].includes(t.status) ? (
                      <ActionButton
                        label="Cancel"
                        confirm="Click again"
                        className="btn ghost sm"
                        run={async () => {
                          const r = await call(`/admin/tasks/${t.id}/cancel`, { method: 'POST' });
                          await reload();
                          return result(r);
                        }}
                      />
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="empty">No work sent yet.</p>
      )}

      {active ? (
        <>
          <h3 style={{ marginTop: 16 }}>Send work to a lawyer</h3>
          <div className="inline-form">
            <div>
              <label htmlFor="wt">Work type</label>
              <select id="wt" value={lawyers ? workType : ''} onChange={(e) => pickType(e.target.value)}>
                <option value="" disabled>
                  Choose…
                </option>
                {['DRAFT', 'NOTARY', 'STAMP', 'NEWS'].map((w) => (
                  <option key={w}>{w}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="lw">Lawyer</label>
              <select id="lw" value={lawyerId} onChange={(e) => setLawyerId(e.target.value)} disabled={!lawyers}>
                <option value="">{lawyers && !lawyers.length ? 'No active lawyer for this work' : 'Choose…'}</option>
                {lawyers?.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} · {l.city} · {l.openTasks} open · {rupees(l.payoutPerTaskPaise)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="due">Due</label>
              <input id="due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
            </div>
          </div>
          <label className="f" htmlFor="brief">
            Brief (what to do; minimum case details; never a mobile number, email or address)
          </label>
          <textarea id="brief" rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} aria-invalid={hasContact} />
          {hasContact ? (
            <p className="err" role="alert">
              Remove the mobile number or email: lawyers must not receive customer contact details.
            </p>
          ) : null}
          <ActionButton
            label="Send case"
            disabled={!lawyerId || !due || brief.trim().length < 10 || hasContact}
            run={async () => {
              const r = await call(`/admin/orders/${o.id}/tasks`, {
                method: 'POST',
                body: { lawyerId, workType, dueAt: new Date(due).toISOString(), brief: brief.trim() },
              });
              if (r.ok) {
                setBrief('');
                setDue('');
                setLawyerId('');
              }
              await reload();
              return result(r);
            }}
          />
        </>
      ) : null}
    </Section>
  );
}
