'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { respondDataRequestSchema } from '@naamsaathi/shared';
import { ActionButton, day, ErrorNote, FormError, Loading, Pill, Section, SubmitButton, TextAreaField, useForm, BackLink } from '@/components/ui';
import { useApi, useLoad } from '@/lib/api';

const answerSchema = respondDataRequestSchema.pick({ response: true });

interface Req { id: string; userId: string; type: string; status: string; details: string | null; response: string | null; dueAt: string; createdAt: string; closedAt: string | null }

export default function RequestPage() {
  return (
    <Suspense fallback={<Loading />}>
      <RequestScreen />
    </Suspense>
  );
}

function RequestScreen() {
  const id = useSearchParams()?.get('id') ?? '';
  const valid = /^[0-9a-f-]{36}$/i.test(id);
  const { call } = useApi();
  const r = useLoad<Req>(valid ? `/admin/data-requests/${id}` : null);
  const answer = useForm(answerSchema, { response: '' });
  const [erased, setErased] = useState('');
  if (!valid) return <ErrorNote text="No request selected." />;
  if (r.error) return <ErrorNote text={r.error} />;
  if (!r.data) return <Loading />;
  const d = r.data;
  const respond = (close: boolean) =>
    answer.submit(async (v) => {
      const x = await call(`/admin/data-requests/${id}/respond`, { method: 'POST', body: { response: v.response.trim(), close } });
      if (!x.ok) return answer.setError('_form', x.message);
      answer.reset({ response: '' });
      await r.reload();
    });
  return (
    <>
      <BackLink href="/requests/" label="Privacy requests" />
      <div className="panel-h">
        <h1 style={{ margin: 0 }}>{d.type.toLowerCase()} request</h1>
        <Pill v={d.status} />
      </div>
      <p className="mut">
        Received {day(d.createdAt)} · due {day(d.dueAt)} {d.closedAt ? `· closed ${day(d.closedAt)}` : ''}
      </p>
      <Section title="What the customer asked">
        <p style={{ whiteSpace: 'pre-wrap' }}>{d.details ?? '(details removed)'}</p>
        <p className="small mut">Opening this request is recorded in the audit log.</p>
      </Section>
      {d.response ? (
        <Section title="Our answer">
          <p style={{ whiteSpace: 'pre-wrap' }}>{d.response}</p>
        </Section>
      ) : null}
      {d.status !== 'CLOSED' ? (
        <Section title="Answer">
          <form onSubmit={respond(true)} noValidate>
            <TextAreaField form={answer} name="response" label="Answer" hint="The customer sees this in My orders and gets an email." rows={5} maxLength={4000} />
            <FormError form={answer} />
            <div className="form-actions">
              <SubmitButton busy={answer.busy} className="btn sm">
                Answer and close
              </SubmitButton>
              <button type="button" className="btn light sm" disabled={answer.busy} onClick={() => void respond(false)()}>
                Answer, keep open
              </button>
            </div>
          </form>
        </Section>
      ) : null}
      {d.type === 'ERASURE' && d.status !== 'CLOSED' ? (
        <Section title="Erase this customer">
          <p className="small">
            Removes name, mobile, email, form answers, addresses, drafts, briefs and consent IP; files are deleted at the next nightly clean-up. Payments stay (tax law).
            Refused while a paid order is still open: finish or cancel and refund it first.
          </p>
          <ActionButton
            label="Erase personal data"
            confirm={{ title: 'Erase this customer’s personal data?', text: 'Name, mobile, email, answers, addresses, drafts and files are removed for good. Payments and invoices stay (tax law). This cannot be undone.', confirmLabel: 'Yes, erase', tone: 'danger' }}
            className="btn ghost sm"
            run={async () => {
              const x = await call<{ orders: number; documents: number }>(`/admin/customers/${d.userId}/erase`, { method: 'POST' });
              if (x.ok) setErased(`Erased: ${x.data.orders} orders, ${x.data.documents} documents queued for deletion.`);
              await r.reload();
              const caseNos = !x.ok && Array.isArray(x.extra['caseNos']) ? ` (${(x.extra['caseNos'] as string[]).join(', ')})` : '';
              return { ok: x.ok, message: x.ok ? undefined : `${x.message}${caseNos}` };
            }}
          />
          {erased ? <p className="alert ok">{erased}</p> : null}
        </Section>
      ) : null}
    </>
  );
}
