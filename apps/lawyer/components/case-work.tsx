'use client';

import { ADDRESS_STAGES, advanceStageSchema, cancelOrderSchema, CANCEL_REASONS, CARRIERS, COLLECT_STAGE, courierSchema, createDraftSchema, DOCUMENT_MIME_TYPES, FINISHED_FILES, holdOrderSchema, HOLD_REASONS, MAX_DOCUMENT_BYTES, rejectDocumentSchema, stepMissing, stepTask, type CarrierKey, type FinishedFileKind } from '@naamsaathi/shared';
import { useEffect, useState } from 'react';
import { ActionButton, day, ErrorNote, Loading, Pill, Section, when } from '@naamsaathi/ui/staff/widgets';
import { useConfirm } from '@naamsaathi/ui/staff/confirm';
import { FilterSelect, FormError, SelectField, SubmitButton, TextAreaField, TextField, useForm } from '@naamsaathi/ui/staff/form';
import { downloadFile, useApi, useLoad, type Call } from '@/lib/api';

type Bi = { en: string; hi: string };
/** What the API gives a lawyer: never the customer's email or payments; address and mobile only at a step that collects or sends papers. */
interface Order {
  id: string;
  caseNo: string;
  plan: { code: string; name: Bi } | null;
  state: string;
  balanceDue: boolean;
  /** present only at a step that collects or sends papers; null = not given yet */
  delivery?: { name: string; line1: string; line2?: string; city: string; stateCode: string; pincode: string; mobile: string | null } | null;
  files: { id: string; kind: string; label: Bi; at: string }[];
  couriers: { id: string; direction: 'FROM_CUSTOMER' | 'TO_CUSTOMER'; carrier: string; carrierName: string; trackingNo: string | null; trackUrl: string | null; sentOn: string; by: string; receivedAt: string | null }[];
  answers: Record<string, unknown>;
  stages: { key: string; label: Bi; status: string; needs: string | null }[];
  documents: { key: string; label: Bi; optional: boolean; status: string; uploads: { id: string; revision: number; status: string; rejectReason: string | null; uploadedAt: string }[] }[];
  drafts: { kind: string; label: Bi; status: string; latest: { id: string; version: number; status: string; body: string | null; changeRequest: string | null } | null }[];
  timeline: { type: string; fromStage: string | null; toStage: string | null; actorRole?: string | null; at: string }[];
}

const result = (r: { ok: boolean; message?: string }) => ({ ok: r.ok, message: 'message' in r ? r.message : undefined });
const words = (k: string) => k.replace(/_/g, ' ').toLowerCase().replace(/^./, (x) => x.toUpperCase());
const asOptions = (list: readonly string[]) => list.map((r) => [r, words(r)] as const);

/** The work on an accepted case. `closed` runs when the order is finished or cancelled (access ends). */
export function CaseWork({ orderId, closed }: { orderId: string; closed: () => Promise<void> }) {
  const { call } = useApi();
  const order = useLoad<Order>(`/lawyer/orders/${orderId}`);
  if (order.error) return <ErrorNote text={order.error} />;
  const o = order.data;
  if (!o) return <Loading />;
  const reload = async () => {
    await order.reload();
  };
  return (
    <>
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
          <Step o={o} call={call} reload={reload} closed={closed} />
          <Courier o={o} call={call} reload={reload} />
          <Documents o={o} call={call} reload={reload} />
          <Drafts o={o} call={call} reload={reload} />
          <Files o={o} call={call} reload={reload} />
        </div>
        <div>
          <Section title="What the customer filled in">
            <dl className="kv">
              {Object.entries(o.answers).map(([k, v]) => (
                <div key={k} style={{ display: 'contents' }}>
                  <dt>{words(k.replace(/([A-Z])/g, '_$1'))}</dt>
                  <dd>{Array.isArray(v) ? v.join(', ') : String(v)}</dd>
                </div>
              ))}
            </dl>
          </Section>
          <HoldOrCancel o={o} call={call} reload={reload} closed={closed} />
          <Section title="Timeline">
            <ul className="log">
              {[...o.timeline].reverse().map((e, i) => (
                <li key={`${e.at}-${i}`}>
                  <b>{words(e.type)}</b>
                  {e.toStage ? ` → ${words(e.toStage)}` : ''}
                  <time dateTime={e.at}>{when(e.at)}</time>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </div>
    </>
  );
}

type Props = { o: Order; call: Call; reload: () => Promise<void> };

const WAITING: Record<string, string> = {
  payment: 'Waiting for the customer to pay.',
  documents: 'Waiting for the customer to upload the documents. You get an email when they are in.',
  verification: 'Check each document below. When all are verified the case moves on by itself.',
  approval: 'Send the drafts below. When the customer approves them the case moves on by itself.',
};

/** The one thing to do now. Steps with a condition finish by themselves; only manual ones have a button. */
function Step({ o, call, reload, closed }: Props & { closed: () => Promise<void> }) {
  const i = o.stages.findIndex((s) => s.status === 'current');
  const current = o.stages[i];
  const last = i === o.stages.length - 1;
  /** the step whose box is ticked (a tick never carries over to the next step) */
  const [ticked, setTicked] = useState('');
  const { upload, busy, note } = useFileUpload({ o, call, reload });
  if (!current) return null;
  const task = stepTask(current.key);
  // the same check the API makes
  const missing = stepMissing(current.key, { files: o.files, couriers: o.couriers, drafts: o.drafts.filter((d) => d.latest).length, confirmed: ticked === current.key });
  const file = task.type === 'file' ? o.files.find((f) => f.kind === task.kind) : undefined;
  return (
    <Section title="Current step">
      <p>
        <b>{current.label.en}</b>
      </p>
      {o.delivery ? (
        <div className="alert" style={{ background: 'var(--soft)' }}>
          <span className="small mut">Customer&apos;s address and mobile (only for the courier of these papers)</span>
          <br />
          <b>{o.delivery.name}</b>
          <br />
          {[o.delivery.line1, o.delivery.line2, o.delivery.city, o.delivery.stateCode].filter(Boolean).join(', ')} {o.delivery.pincode}
          {o.delivery.mobile ? (
            <>
              <br />
              Mobile: <b>{o.delivery.mobile}</b>
            </>
          ) : null}
        </div>
      ) : o.delivery === null ? (
        <p className="alert warn">The customer has not given an address yet. We have asked them; you get an email when it is here.</p>
      ) : null}
      {o.state === 'ON_HOLD' ? (
        <p className="row">
          <span>The case is on hold.</span>
          <ActionButton
            label="Resume work"
            run={async () => {
              const r = await call(`/lawyer/orders/${o.id}/resume`, { method: 'POST' });
              await reload();
              return result(r);
            }}
          />
        </p>
      ) : current.needs ? (
        <p className="mut">{WAITING[current.needs]}</p>
      ) : last && o.balanceDue ? (
        <p className="alert warn">The customer has a balance to pay. The case can be finished after that.</p>
      ) : (
        <>
          {task.type === 'file' ? (
            <div className="step-task">
              <p>
                <b>To do: upload the {FINISHED_FILES[task.kind].en.toLowerCase()}</b>
                <br />
                <span className="small mut">{file ? `Uploaded ${when(file.at)}. The customer can download it.` : 'PDF, JPG or PNG, up to 5 MB. The customer downloads it in My orders.'}</span>
              </p>
              <UploadButton label={file ? 'Replace the file' : 'Upload'} busy={busy} className={file ? 'btn light sm up' : 'btn sm up'} pick={(f) => upload(task.kind, f)} />
              {note ? (
                <p className={`alert ${note.ok ? 'ok' : 'bad'}`} role="status">
                  {note.text}
                </p>
              ) : null}
            </div>
          ) : null}
          {task.type === 'confirm' ? (
            <label className="chk step-task">
              <input type="checkbox" checked={ticked === current.key} onChange={(e) => setTicked(e.target.checked ? current.key : '')} />
              <span>{task.text}</span>
            </label>
          ) : null}
          {missing && task.type !== 'confirm' ? <p className="alert warn">{missing.message}</p> : null}
        <ActionButton
          disabled={missing !== null}
          label={last ? 'Finish the case' : 'Mark this step done'}
          confirm={
            last
              ? { title: 'Finish this case?', text: `${o.files.length ? '' : 'You have not added any finished document for the customer. '}The customer is told the case is complete, it closes for you and your fee goes to the team for approval.`, confirmLabel: 'Yes, finish it', tone: 'question' }
              : { title: `Is “${current.label.en}” done?`, text: 'The customer gets a message. This cannot be undone.', confirmLabel: 'Yes, it is done', tone: 'question' }
          }
          run={async () => {
            const r = await call(`/lawyer/orders/${o.id}/advance`, { method: 'POST', body: advanceStageSchema.parse({ fromStageKey: current.key, ...(ticked === current.key && { confirmed: true }) }) });
            await (r.ok && last ? closed() : reload());
            return result(r);
          }}
        />
        </>
      )}
    </Section>
  );
}

/** Papers on their way: shown at the steps that collect or send them, and after that while there is something to show. */
function Courier({ o, call, reload }: Props) {
  const [editing, setEditing] = useState(false);
  const stage = o.stages.find((s) => s.status === 'current')?.key ?? '';
  const atStep = ADDRESS_STAGES.includes(stage);
  if (!atStep && !o.couriers.length) return null;
  const direction = stage === COLLECT_STAGE ? 'FROM_CUSTOMER' : 'TO_CUSTOMER';
  const open = atStep ? o.couriers.find((c) => c.direction === direction && !c.receivedAt) : undefined;
  const any = o.couriers.some((c) => c.direction === direction);
  return (
    <Section title="Courier">
      {o.couriers.map((c) => (
        <div key={c.id} className="block-sep">
          <p style={{ margin: 0 }}>
            <b>{c.direction === 'TO_CUSTOMER' ? 'To the customer' : 'From the customer'}</b> <Pill v={c.receivedAt ? 'RECEIVED' : 'ON_THE_WAY'} />
          </p>
          <p style={{ margin: '4px 0 10px' }}>
            {c.carrierName}
            {c.trackingNo ? (
              <>
                {' · '}
                <span className="mono">{c.trackingNo}</span>
              </>
            ) : null}
            <br />
            <span className="small mut">
              {c.trackingNo ? 'Sent' : 'Given'} {day(c.sentOn)}
              {c.by === 'CUSTOMER' ? ' by the customer' : ''}
              {c.receivedAt && c.trackingNo ? ` · received ${when(c.receivedAt)}` : ''}
            </span>
          </p>
          <div className="row">
            {c.trackUrl ? (
              <a className="btn light sm" href={c.trackUrl} target="_blank" rel="noopener noreferrer">
                Track
              </a>
            ) : null}
            {!c.receivedAt ? (
              <ActionButton
                label={c.direction === 'TO_CUSTOMER' ? 'Mark as delivered' : 'I have received it'}
                confirm={{ title: 'Has it arrived?', text: c.direction === 'TO_CUSTOMER' ? 'Only when the customer has it.' : 'Only when the original papers are with you.', confirmLabel: 'Yes, it has', tone: 'question' }}
                run={async () => {
                  const r = await call(`/lawyer/orders/${o.id}/courier/${c.id}/received`, { method: 'POST' });
                  await reload();
                  return result(r);
                }}
              />
            ) : null}
            {c.id === open?.id && !editing ? (
              <button type="button" className="btn ghost sm" onClick={() => setEditing(true)}>
                Correct
              </button>
            ) : null}
          </div>
        </div>
      ))}
      {atStep && (editing || (!open && !any)) ? (
        <CourierForm
          key={open?.id ?? 'new'}
          o={o}
          now={open}
          collect={direction === 'FROM_CUSTOMER'}
          call={call}
          done={async () => {
            setEditing(false);
            await reload();
          }}
        />
      ) : null}
    </Section>
  );
}

const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const NOTHING = { carrier: '' as CarrierKey, trackingNo: '' as string | undefined, sentOn: '' };

function CourierForm({ o, now, collect, call, done }: { o: Order; now?: Order['couriers'][number]; collect: boolean; call: Call; done: () => Promise<void> }) {
  const f = useForm(courierSchema, now ? { carrier: now.carrier as CarrierKey, carrierName: now.carrier === 'OTHER' ? now.carrierName : undefined, trackingNo: now.trackingNo ?? undefined, sentOn: now.sentOn } : { ...NOTHING, carrierName: undefined, sentOn: today() });
  const confirm = useConfirm();
  const other = f.values.carrier === 'OTHER';
  const hand = f.values.carrier === 'HAND';
  // papers given in person have no number
  useEffect(() => {
    f.set('trackingNo', hand ? undefined : (now?.trackingNo ?? ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it switches
  }, [hand]);
  return (
    <form
      noValidate
      onSubmit={f.submit(async (v) => {
        if (hand) {
          const ok = await confirm({
            title: collect ? 'Do you have the original papers?' : 'Did you give the papers in person?',
            text: collect ? 'Only when the customer has handed them to you.' : 'The customer gets a message saying they have the papers. This cannot be changed afterwards.',
            confirmLabel: 'Yes',
            tone: 'question',
          });
          if (!ok) return;
        }
        const { carrierName, ...rest } = v;
        const r = await call(`/lawyer/orders/${o.id}/courier`, { method: 'POST', body: { ...rest, ...(v.carrier === 'OTHER' && { carrierName }) } });
        if (!r.ok) return f.setError('_form', r.message);
        await done();
      })}
    >
      <p className="small mut">{collect ? 'How do the original papers come to you: by courier, or in person? The customer can also add the courier if they send them.' : 'How do the papers go to the customer: by courier, or in person? The customer gets a message.'}</p>
      <div className="form-grid">
        <SelectField form={f} name="carrier" label="Courier company, or in person" placeholder="Choose…" options={Object.entries(CARRIERS).map(([k, c]) => [k, k === 'HAND' && collect ? 'Received in person' : c.name] as const)} />
        {other ? <TextField form={f} name="carrierName" label="Company name" maxLength={40} /> : null}
        {hand ? null : <TextField form={f} name="trackingNo" label="Tracking number" maxLength={30} autoComplete="off" />}
        <TextField form={f} name="sentOn" label={hand ? (collect ? 'Received on' : 'Given on') : 'Sent on'} type="date" />
      </div>
      <FormError form={f} />
      <div className="form-actions">
        <SubmitButton busy={f.busy} className="btn sm">
          {hand ? 'Save' : 'Save courier details'}
        </SubmitButton>
      </div>
    </form>
  );
}

function HoldOrCancel({ o, call, reload, closed }: Props & { closed: () => Promise<void> }) {
  const post: Post = async (path, body) => {
    const r = await call(`/lawyer/orders/${o.id}/${path}`, { method: 'POST', body });
    await (r.ok && path === 'cancel' ? closed() : reload());
    return result(r);
  };
  return (
    <Section title="Hold or cancel">
      {o.state === 'IN_PROGRESS' ? <HoldForm post={post} /> : null}
      <CancelForm post={post} />
      <p className="small mut">The customer gets a message for each of these. Any refund is made by the NaamSaathi team.</p>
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
          text: 'The customer is told, the case closes for you and the team decides on the refund and your fee. This cannot be undone.',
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

function Documents({ o, call, reload }: Props) {
  if (!o.documents.length) return null;
  const at = (docId: string) => `/lawyer/orders/${o.id}/documents/${docId}`;
  return (
    <Section title="Documents">
      <p className="small mut">Opening a document is recorded. Use them only for this case, and do not keep copies.</p>
      {o.documents.map((d) => {
        const u = d.uploads[0];
        const review = u?.status === 'UNDER_REVIEW';
        return (
          <div className="doc-block" key={d.key}>
            <div className="doc" style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
              <div>
                <b>{d.label.en}</b> {d.optional ? <span className="mut small">(optional)</span> : null} <Pill v={d.status} />
                <small>
                  {u ? `Upload ${u.revision} · ${when(u.uploadedAt)}` : 'Not uploaded yet'}
                  {u?.rejectReason ? ` · rejected: ${u.rejectReason}` : ''}
                </small>
              </div>
              {u ? (
                <div className="row">
                  <ActionButton
                    label="View"
                    className="btn light sm"
                    run={async () => {
                      const r = await call<{ url: string }>(`${at(u.id)}/download`);
                      if (r.ok) window.open(r.data.url, '_blank', 'noopener');
                      return result(r);
                    }}
                  />
                  {review ? (
                    <ActionButton
                      label="Verify"
                      run={async () => {
                        const r = await call(`${at(u.id)}/verify`, { method: 'POST' });
                        await reload();
                        return result(r);
                      }}
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
            {u && review ? <RejectForm path={`${at(u.id)}/reject`} what={d.label.en} call={call} reload={reload} /> : null}
          </div>
        );
      })}
    </Section>
  );
}

function RejectForm({ path, what, call, reload }: { path: string; what: string; call: Call; reload: () => Promise<void> }) {
  const f = useForm(rejectDocumentSchema, { reason: '' });
  return (
    <form
      className="inline-form row-form"
      noValidate
      aria-label={`Reject ${what}`}
      onSubmit={f.submit(async (v) => {
        const r = await call(path, { method: 'POST', body: { reason: v.reason.trim() } });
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

/** The checked S3 upload of one finished document; a second one of the same kind replaces the first (asked). */
function useFileUpload({ o, call, reload }: Props) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const base = `/lawyer/orders/${o.id}/files`;

  async function upload(kind: FinishedFileKind, file: File) {
    const has = o.files.find((f) => f.kind === kind);
    setNote(null);
    if (file.size > MAX_DOCUMENT_BYTES) return setNote({ ok: false, text: 'The file is larger than 5 MB.' });
    if (!(DOCUMENT_MIME_TYPES as readonly string[]).includes(file.type)) return setNote({ ok: false, text: 'Only PDF, JPG or PNG files can be uploaded.' });
    if (has && !(await confirm({ title: `Replace “${has.label.en}”?`, text: 'The file the customer has now is deleted.', confirmLabel: 'Yes, replace it', tone: 'question' }))) return;
    setBusy(true);
    const intent = await call<{ upload: { url: string; fields: Record<string, string> }; uploadToken: string }>(`${base}/upload-url`, { method: 'POST', body: { kind, fileName: file.name.slice(0, 150) || 'file', mimeType: file.type, sizeBytes: file.size } });
    if (!intent.ok) {
      setBusy(false);
      return setNote({ ok: false, text: intent.status === 503 ? 'Uploads are not available right now. Please try again later.' : intent.message });
    }
    // straight to private S3: the policy fields first, the file last
    const form = new FormData();
    for (const [k, v] of Object.entries(intent.data.upload.fields)) form.append(k, v);
    form.append('file', file);
    const s3 = await fetch(intent.data.upload.url, { method: 'POST', body: form }).catch(() => null);
    if (!s3?.ok) {
      setBusy(false);
      return setNote({ ok: false, text: 'The upload did not finish. Please try again.' });
    }
    const done = await call(base, { method: 'POST', body: { uploadToken: intent.data.uploadToken } });
    setBusy(false);
    setNote(done.ok ? { ok: true, text: 'Uploaded. The customer has been told they can download it.' } : { ok: false, text: done.message });
    await reload();
  }

  return { upload, busy, note };
}

function UploadButton({ label, busy, className, pick }: { label: string; busy: boolean; className: string; pick: (f: File) => Promise<void> }) {
  return (
    <label className={className}>
      {busy ? 'Uploading…' : label}
      <input
        type="file"
        accept="application/pdf,image/jpeg,image/png"
        disabled={busy}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void pick(f);
        }}
      />
    </label>
  );
}

/** What the customer downloads: one current file of each kind; a new one replaces the old. */
function Files({ o, call, reload }: Props) {
  const [kind, setKind] = useState<FinishedFileKind>('SIGNED_DOCUMENT');
  const { upload, busy, note } = useFileUpload({ o, call, reload });
  const base = `/lawyer/orders/${o.id}/files`;
  const has = o.files.find((f) => f.kind === kind);

  return (
    <Section title="Finished documents for the customer">
      <p className="small mut">The customer downloads these in My orders. The team also looks at them before approving your fee.</p>
      {o.files.map((f) => (
        <div className="doc-block" key={f.id}>
          <div className="doc" style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
            <div>
              <b>{f.label.en}</b>
              <small>{when(f.at)}</small>
            </div>
            <div className="row">
              <ActionButton
                label="Open"
                className="btn light sm"
                run={async () => {
                  const r = await call<{ url: string }>(`${base}/${f.id}/download`);
                  if (r.ok) window.open(r.data.url, '_blank', 'noopener');
                  return result(r);
                }}
              />
              <ActionButton
                label="Delete"
                className="btn ghost sm"
                confirm={{ title: `Delete “${f.label.en}”?`, text: 'The customer can no longer download it.', confirmLabel: 'Yes, delete', tone: 'danger' }}
                run={async () => {
                  const r = await call(`${base}/${f.id}`, { method: 'DELETE' });
                  await reload();
                  return result(r);
                }}
              />
            </div>
          </div>
        </div>
      ))}
      <div className="inline-form">
        <FilterSelect id="file-kind" label="Kind of document" value={kind} onChange={(v) => setKind(v as FinishedFileKind)} options={Object.entries(FINISHED_FILES).map(([k, l]) => [k, l.en] as const)} />
        <UploadButton label={has ? 'Replace the file' : 'Upload (up to 5 MB)'} busy={busy} className="btn sm up" pick={(f) => upload(kind, f)} />
      </div>
      {note ? (
        <p className={`alert ${note.ok ? 'ok' : 'bad'}`} role="status">
          {note.text}
        </p>
      ) : null}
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

function Drafts({ o, call, reload }: Props) {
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
            <PrintDraft id={d.latest.id} path={`/lawyer/orders/${o.id}/drafts/${d.latest.id}/pdf`} fileName={`${o.caseNo}-${d.kind}-v${d.latest.version}.pdf`} />
          ) : null}
          {d.latest?.changeRequest ? <p className="alert warn">Customer asked: {d.latest.changeRequest}</p> : null}
          {d.status !== 'APPROVED' ? <DraftForm key={d.latest?.id ?? 'new'} o={o} d={d} call={call} reload={reload} /> : null}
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
        const r = await call(`/lawyer/orders/${o.id}/drafts`, { method: 'POST', body: { kind: d.kind, body: v.body.trim() } });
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
