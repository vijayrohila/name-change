'use client';

import { declineTaskSchema, DOCUMENT_MIME_TYPES, MAX_DOCUMENT_BYTES, TASK_DECLINE_REASONS } from '@naamsaathi/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { ActionButton, day, ErrorNote, Loading, Pill, rupees, Section, when } from '@naamsaathi/ui/staff/widgets';
import { BackLink } from '@naamsaathi/ui/staff/shell';
import { useConfirm } from '@naamsaathi/ui/staff/confirm';
import { FilterSelect, FormError, SelectField, SubmitButton, useForm } from '@naamsaathi/ui/staff/form';
import { downloadFile, useApi, useLoad } from '@/lib/api';

interface Task {
  id: string;
  caseNo: string;
  service: { en: string; hi: string };
  stateCode: string;
  caseType: string | null;
  workType: string;
  status: string;
  /** null once the task is declined, cancelled or finished */
  brief: string | null;
  dueAt: string;
  payoutPaise: number;
  declineReason: string | null;
  returnReason: string | null;
  result: { mimeType: string; submittedAt: string } | null;
  approvedAt: string | null;
  drafts: { id: string; kind: string; version: number; body: string | null }[];
}

const RETURN_TEXT: Record<string, string> = {
  WRONG_FILE: 'The wrong file was uploaded.',
  INCOMPLETE: 'The work is not complete.',
  POOR_QUALITY: 'The scan or photo is not clear enough.',
  DETAILS_WRONG: 'Some details do not match the case.',
  OTHER: 'Please contact the NaamSaathi team.',
};

export default function TaskPage() {
  return (
    <Suspense fallback={<Loading />}>
      <TaskScreen />
    </Suspense>
  );
}

function TaskScreen() {
  const id = useSearchParams()?.get('id') ?? '';
  const valid = /^[0-9a-f-]{36}$/i.test(id);
  const { call } = useApi();
  const t = useLoad<Task>(valid ? `/lawyer/tasks/${id}` : null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  if (!valid) return <ErrorNote text="No case selected." />;
  if (t.error) return <ErrorNote text={t.error} />;
  if (!t.data) return <Loading />;
  const d = t.data;
  const act = (path: string, body?: unknown) => async () => {
    const r = await call(`/lawyer/tasks/${id}/${path}`, { method: 'POST', body });
    await t.reload();
    return { ok: r.ok, message: r.ok ? undefined : r.message };
  };

  async function upload(file: File) {
    setNote(null);
    if (file.size > MAX_DOCUMENT_BYTES) return setNote({ ok: false, text: 'The file is larger than 5 MB.' });
    if (!(DOCUMENT_MIME_TYPES as readonly string[]).includes(file.type)) return setNote({ ok: false, text: 'Only PDF, JPG or PNG files can be uploaded.' });
    setBusy(true);
    const intent = await call<{ upload: { url: string; fields: Record<string, string> }; uploadToken: string }>(`/lawyer/tasks/${id}/result/upload-url`, {
      method: 'POST',
      body: { fileName: file.name.slice(0, 150) || 'work', mimeType: file.type, sizeBytes: file.size },
    });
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
    const done = await call(`/lawyer/tasks/${id}/result`, { method: 'POST', body: { uploadToken: intent.data.uploadToken } });
    setBusy(false);
    setNote(done.ok ? { ok: true, text: 'Uploaded and sent to the NaamSaathi team for review.' } : { ok: false, text: done.message });
    await t.reload();
  }

  const canUpload = d.status === 'ACCEPTED' || d.status === 'REJECTED';
  return (
    <>
      <BackLink href="/tasks/" label="My cases" />
      <div className="panel-h">
        <h1 style={{ margin: 0 }}>
          {d.caseNo} · {d.workType}
        </h1>
        <Pill v={d.status} />
      </div>
      <p className="mut">
        {d.service.en} · {d.stateCode}
        {d.caseType ? ` · ${d.caseType}` : ''} · due {day(d.dueAt)} · payout {rupees(d.payoutPaise)}
      </p>

      <div className="grid2">
        <div>
          <Section title="What to do">
            {d.brief !== null ? <p style={{ whiteSpace: 'pre-wrap' }}>{d.brief}</p> : <p className="mut">This task is closed, so its details are no longer shown.</p>}
          </Section>
          {d.drafts.length ? (
            <Section title="Approved text">
              <p className="small mut">The customer approved this text. Use it exactly as written.</p>
              {d.drafts.map((x) => (
                <div key={x.kind}>
                  <h3>
                    {x.kind.replace(/_/g, ' ')} <span className="small mut">version {x.version}</span>
                  </h3>
                  <pre className="draft">{x.body}</pre>
                  <PrintDraft id={x.id} path={`/lawyer/tasks/${d.id}/drafts/${x.id}/pdf`} fileName={`${d.caseNo}-${x.kind}-v${x.version}.pdf`} />
                </div>
              ))}
            </Section>
          ) : null}
        </div>
        <div>
          {d.status === 'NEW' ? (
            <Section title="Take this case?">
              <div className="row">
                <ActionButton label="Accept" run={act('accept')} />
              </div>
              <DeclineForm run={(reason) => act('decline', { reason })()} />
            </Section>
          ) : null}

          {d.status === 'REJECTED' && d.returnReason ? (
            <p className="alert warn" role="status">
              Returned by the team: {RETURN_TEXT[d.returnReason] ?? d.returnReason} Please upload the work again.
            </p>
          ) : null}

          {canUpload || d.result ? (
            <Section title="Your work">
              {d.result ? (
                <p className="row">
                  <span>
                    Uploaded {when(d.result.submittedAt)} ({d.result.mimeType})
                  </span>
                  <ActionButton
                    label="Open"
                    className="btn light sm"
                    run={async () => {
                      const r = await call<{ url: string }>(`/lawyer/tasks/${id}/result/download`);
                      if (r.ok) window.open(r.data.url, '_blank', 'noopener');
                      return { ok: r.ok, message: r.ok ? undefined : r.message };
                    }}
                  />
                </p>
              ) : null}
              {canUpload ? (
                <label className="btn sm up">
                  {busy ? 'Uploading…' : d.result ? 'Upload again' : 'Upload work (PDF, JPG or PNG, up to 5 MB)'}
                  <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    disabled={busy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void upload(f);
                    }}
                  />
                </label>
              ) : null}
              {d.status === 'SUBMITTED' ? <p className="small mut">With the NaamSaathi team for review.</p> : null}
              {d.status === 'APPROVED' ? <p className="alert ok">Approved {day(d.approvedAt)}. It will be in your next payout.</p> : null}
              {note ? (
                <p className={`alert ${note.ok ? 'ok' : 'bad'}`} role="status">
                  {note.text}
                </p>
              ) : null}
            </Section>
          ) : null}
          {d.status === 'DECLINED' ? <p className="alert warn">You declined this case{d.declineReason ? ` (${d.declineReason.toLowerCase().replace(/_/g, ' ')})` : ''}.</p> : null}
          {d.status === 'CANCELLED' ? <p className="alert warn">The team cancelled this case. No more work is needed.</p> : null}
        </div>
      </div>
    </>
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

const DECLINE_OPTIONS = TASK_DECLINE_REASONS.map((r) => [r, r.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())] as const);

function DeclineForm({ run }: { run: (reason: string) => Promise<{ ok: boolean; message?: string }> }) {
  const f = useForm(declineTaskSchema, { reason: '' as (typeof TASK_DECLINE_REASONS)[number] });
  const confirm = useConfirm();
  return (
    <form
      className="inline-form"
      noValidate
      onSubmit={f.submit(async (v) => {
        const ok = await confirm({
          title: 'Decline this case?',
          text: 'The NaamSaathi team will give it to another lawyer. You cannot take it back after declining.',
          confirmLabel: 'Yes, decline',
          cancelLabel: 'Keep the case',
          tone: 'danger',
        });
        if (!ok) return;
        const r = await run(v.reason);
        if (!r.ok) f.setError('_form', r.message ?? 'Failed');
      })}
    >
      <SelectField form={f} name="reason" label="Or decline, reason" placeholder="Choose a reason" options={DECLINE_OPTIONS} />
      <SubmitButton busy={f.busy} className="btn ghost sm">
        Decline
      </SubmitButton>
      <FormError form={f} />
    </form>
  );
}
