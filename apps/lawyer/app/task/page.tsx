'use client';

import { declineTaskSchema, INDIAN_STATES, TASK_DECLINE_REASONS } from '@naamsaathi/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { ActionButton, day, ErrorNote, Loading, Pill, rupees, Section, when } from '@naamsaathi/ui/staff/widgets';
import { BackLink } from '@naamsaathi/ui/staff/shell';
import { useConfirm } from '@naamsaathi/ui/staff/confirm';
import { FormError, SelectField, SubmitButton, useForm } from '@naamsaathi/ui/staff/form';
import { CaseWork } from '@/components/case-work';
import { useApi, useLoad } from '@/lib/api';

interface Offer {
  steps: { key: string; label: string; needs: string | null; drafts: string[]; address: boolean; status: 'done' | 'current' | 'upcoming' }[];
  documents: { label: string; optional: boolean; status: string }[];
}
interface Task {
  id: string;
  /** set while this lawyer may work on the order */
  orderId: string | null;
  consentWithdrawn: boolean;
  caseNo: string;
  service: { en: string; hi: string };
  plan: string | null;
  stateCode: string;
  caseType: string | null;
  givenAt: string;
  offer: Offer | null;
  status: string;
  note: string | null;
  dueAt: string;
  payoutPaise: number;
  costs: string | null;
  declineReason: string | null;
  approvedAt: string | null;
}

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

  if (!valid) return <ErrorNote text="No case selected." />;
  if (t.error) return <ErrorNote text={t.error} />;
  if (!t.data) return <Loading />;
  const d = t.data;
  const act = (path: string, body?: unknown) => async () => {
    const r = await call(`/lawyer/tasks/${id}/${path}`, { method: 'POST', body });
    await t.reload();
    return { ok: r.ok, message: r.ok ? undefined : r.message };
  };

  return (
    <>
      <BackLink href="/tasks/" label="My cases" />
      <div className="panel-h">
        <h1 style={{ margin: 0 }}>
          {d.caseNo} · {d.service.en}
        </h1>
        <Pill v={d.status} />
      </div>
      <p className="mut">
        {d.plan ? `${d.plan} plan · ` : ''}
        {stateName(d.stateCode)}
        {d.caseType ? ` · ${d.caseType}` : ''} · due {day(d.dueAt)} · your fee {rupees(d.payoutPaise)}
      </p>
      {d.note ? (
        <Section title="Note from the team">
          <p style={{ whiteSpace: 'pre-wrap' }}>{d.note}</p>
        </Section>
      ) : null}

      {d.consentWithdrawn ? (
        <p className="alert warn">The customer has withdrawn their consent to use their data. Please stop work on this case: it is closed to you until the NaamSaathi team tells you otherwise.</p>
      ) : null}

      {d.status === 'NEW' && !d.consentWithdrawn ? (
        <div className="grid2">
          <div>{d.offer ? <WorkAhead offer={d.offer} /> : null}</div>
          <div>
            <Section title="Take this case?">
              <p className="small mut" style={{ margin: 0 }}>
                Your fee for the whole case
              </p>
              <p className="stat-value" style={{ margin: '2px 0 12px' }}>
                {rupees(d.payoutPaise)}
              </p>
              <p className={`alert ${d.costs === 'SEPARATE' ? 'ok' : 'warn'}`}>{COSTS[d.costs ?? ''] ?? COSTS_UNKNOWN}</p>
              <dl className="kv">
                <dt>Due</dt>
                <dd>{when(d.dueAt)}</dd>
                <dt>Service</dt>
                <dd>{d.service.en}</dd>
                {d.plan ? (
                  <>
                    <dt>Plan</dt>
                    <dd>{d.plan}</dd>
                  </>
                ) : null}
                {d.caseType ? (
                  <>
                    <dt>Case type</dt>
                    <dd>{d.caseType}</dd>
                  </>
                ) : null}
                <dt>State</dt>
                <dd>{stateName(d.stateCode)}</dd>
                <dt>Given to you</dt>
                <dd>{when(d.givenAt)}</dd>
              </dl>
              <p className="small mut" style={{ marginTop: 12 }}>
                The team approves the fee when the case is closed; it is then in your next payout. The customer&apos;s details and papers open after you accept.
              </p>
              <div className="row">
                <ActionButton label={`Accept for ${rupees(d.payoutPaise)}`} className="btn" run={act('accept')} />
              </div>
              <DeclineForm run={(reason) => act('decline', { reason })()} />
            </Section>
          </div>
        </div>
      ) : null}

      {d.status === 'ACCEPTED' && !d.consentWithdrawn ? <p className="small mut">{COSTS[d.costs ?? ''] ?? 'It is not written down who pays the notary, stamp paper, newspaper, Gazette fee and courier costs. Please ask the NaamSaathi team.'}</p> : null}
      {d.orderId ? <CaseWork orderId={d.orderId} closed={t.reload} /> : null}

      {d.status === 'SUBMITTED' ? <p className="alert ok">This case is closed. Your fee is with the NaamSaathi team for approval.</p> : null}
      {d.status === 'APPROVED' ? <p className="alert ok">Fee approved {day(d.approvedAt)}. It will be in your next payout.</p> : null}
      {d.status === 'DECLINED' ? <p className="alert warn">You declined this case{d.declineReason ? ` (${d.declineReason.toLowerCase().replace(/_/g, ' ')})` : ''}.</p> : null}
      {d.status === 'CANCELLED' ? <p className="alert warn">The team took this case back. No more work is needed.</p> : null}
    </>
  );
}

const stateName = (code: string) => INDIAN_STATES.find((s) => s[0] === code)?.[1] ?? code;

/** Notary, stamp paper, newspaper ad, Gazette fee and courier: as agreed when the case was given. */
const COSTS: Record<string, string> = {
  INCLUDED: 'Notary, stamp paper, newspaper, Gazette fee and courier costs are included in this fee: you pay them.',
  SEPARATE: 'Notary, stamp paper, newspaper, Gazette fee and courier costs are not part of this fee. Keep every receipt: the NaamSaathi team pays them back.',
};
const COSTS_UNKNOWN = 'Ask the NaamSaathi team who pays the notary, stamp paper, newspaper, Gazette fee and courier costs before you accept.';

/** What a step means for the lawyer, in one line. */
function stepWork(s: Offer['steps'][number]): { who: string; text: string } {
  if (s.needs === 'payment') return { who: 'Customer', text: 'Pays for the order.' };
  if (s.needs === 'documents') return { who: 'Customer', text: 'Uploads the documents listed below.' };
  if (s.needs === 'verification') return { who: 'You', text: 'Check each document; verify it, or reject it with a reason.' };
  if (s.needs === 'approval') return { who: 'You', text: `Write: ${s.drafts.join(', ').toLowerCase()}. The customer reads and approves, or asks for changes.` };
  if (s.address) return { who: 'You', text: 'Arrange the courier. The customer’s address and mobile are shown at this step.' };
  return { who: 'You', text: 'Get this done and mark the step as finished. Upload the paper for the customer if there is one.' };
}

const DOC_TEXT: Record<string, string> = { MISSING: 'not uploaded yet', UNDER_REVIEW: 'waiting for your check', VERIFIED: 'already verified', REJECTED: 'customer to upload again' };

/** Everything the lawyer takes on, before they accept: each step, who does it, and the papers to check. */
function WorkAhead({ offer }: { offer: Offer }) {
  const left = offer.steps.filter((s) => s.status !== 'done');
  const yours = left.filter((s) => stepWork(s).who === 'You').length;
  return (
    <>
      <Section title="What you will do">
        <p className="mut">
          {left.length} step{left.length === 1 ? '' : 's'} left, {yours} of them yours. You handle the case until the last one.
        </p>
        <ol className="work-list">
          {offer.steps.map((s) => {
            const w = stepWork(s);
            return (
              <li key={s.key} className={s.status}>
                <div>
                  <b>{s.label}</b> <span className={`pill ${s.status === 'done' ? 'ok' : w.who === 'You' ? 'cor' : ''}`}>{s.status === 'done' ? 'done' : w.who === 'You' ? 'your work' : 'customer'}</span>
                  {s.status === 'current' ? <span className="small mut"> · now here</span> : null}
                  {s.status !== 'done' ? <small>{w.text}</small> : null}
                </div>
              </li>
            );
          })}
        </ol>
      </Section>
      {offer.documents.length ? (
        <Section title="Documents you will check">
          <ul className="log">
            {offer.documents.map((x) => (
              <li key={x.label}>
                {x.label} {x.optional ? <span className="small mut">(optional)</span> : null}
                <span className="small mut"> · {DOC_TEXT[x.status] ?? x.status.toLowerCase()}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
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
