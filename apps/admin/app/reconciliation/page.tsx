'use client';

import Link from 'next/link';
import { reconcileRunSchema } from '@naamsaathi/shared';
import { useState } from 'react';
import { z } from 'zod';
import { ErrorNote, FormError, Loading, Pill, rupees, Section, SubmitButton, TextField, useForm, when } from '@/components/ui';
import { useApi, useLoad } from '@/lib/api';

interface Issue { kind: string; razorpayPaymentId: string; razorpayOrderId: string | null; paymentId?: string; orderId?: string; amountPaise?: number; theirAmountPaise?: number; resolved?: boolean }
interface Run { day: string; status: string; trigger: string; checked: number; repaired: number; issues: Issue[]; error: string | null; startedAt: string; finishedAt: string | null }

/** What each finding means, and what the team should do about it. */
const KIND: Record<string, { label: string; todo: string }> = {
  MISSED_CAPTURE: { label: 'Paid at Razorpay, missing here', todo: 'Recorded automatically (the order and invoice are updated). If it says "not repaired", the amount did not match: check the order.' },
  UNKNOWN_PAYMENT: { label: 'Payment on an order we did not create', todo: 'Check in the Razorpay dashboard whose payment this is; refund it there if it is not ours.' },
  AMOUNT_MISMATCH: { label: 'Amount differs', todo: 'Compare the payment in Razorpay and on the order before doing anything else.' },
  REFUND_MISMATCH: { label: 'Refunded amount differs', todo: 'A refund may still be pending at Razorpay; if it stays, compare the refunds on the order.' },
  STATUS_MISMATCH: { label: 'Paid at Razorpay, not paid here', todo: 'Open the order and check the payment; contact support if it does not update.' },
  NOT_CAPTURED: { label: 'Money held, not captured', todo: 'Razorpay returns it to the customer by itself after a few days, or capture it in the Razorpay dashboard.' },
  SECOND_PAYMENT: { label: 'Second payment on a paid order', todo: 'The customer paid twice: refund the extra payment from the order page.' },
  REFUND_UNKNOWN: { label: 'Refund made at Razorpay, not recorded here', todo: 'Someone refunded this in the Razorpay dashboard. Record it on the order so the books and the GST credit note match.' },
  REFUND_STUCK: { label: 'Refund waiting for 2 days', todo: 'Check the refund in the Razorpay dashboard. If it never reached Razorpay, mark it failed and refund again from the order page.' },
  NOT_PAID_THERE: { label: 'Paid here, not captured at Razorpay', todo: 'Serious: check the payment in Razorpay at once and put the order on hold if it was not paid.' },
};

const ist = (offsetDays: number) => new Date(Date.now() + 5.5 * 3_600_000 - offsetDays * 86_400_000).toISOString().slice(0, 10);

const dayForm = z.object({
  day: z
    .string()
    .min(1, 'Choose a day')
    .pipe(reconcileRunSchema.shape.day)
    .refine((d) => d <= ist(0), 'The day cannot be in the future'),
});

export default function Reconciliation() {
  const { call } = useApi();
  const runs = useLoad<Run[]>('/admin/reconciliation?limit=30');
  const f = useForm(dayForm, { day: ist(1) });
  const [result, setResult] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  return (
    <>
      <h1>Payment check</h1>
      <p className="mut small">
        Every morning at 04:00 India time, yesterday&apos;s payments are compared with Razorpay&apos;s. A payment that Razorpay captured but we missed is recorded
        automatically; anything else is listed here and the admins get an email.
      </p>

      <Section title="Check a day now">
        <form
          className="inline-form"
          noValidate
          onSubmit={f.submit(async ({ day }) => {
            setResult('');
            const r = await call<Run>('/admin/reconciliation/run', { method: 'POST', body: { day } });
            if (!r.ok) return f.setError('_form', r.message);
            await runs.reload();
            setOpen(r.data.day);
            setResult(r.data.status === 'OK' ? `${r.data.day}: everything matches.` : `${r.data.day}: ${r.data.issues.length} finding(s), listed below.`);
          })}
        >
          <TextField form={f} name="day" label="Day" type="date" max={ist(0)} />
          <SubmitButton busy={f.busy} className="btn sm">
            Check this day
          </SubmitButton>
        </form>
        <FormError form={f} />
        {result ? (
          <p className="alert ok" role="status">
            {result}
          </p>
        ) : null}
      </Section>

      {runs.error ? <ErrorNote text={runs.error} /> : null}
      {!runs.data ? (
        <Loading />
      ) : runs.data.length === 0 ? (
        <p className="mut">No checks yet.</p>
      ) : (
        <div className="card list-card">
          <table className="stack">
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col">Result</th>
                <th scope="col">Razorpay payments</th>
                <th scope="col">Repaired</th>
                <th scope="col">Findings</th>
                <th scope="col">Checked at</th>
              </tr>
            </thead>
            <tbody>
              {runs.data.map((r) => {
                const d = r.day.slice(0, 10);
                return (
                  <tr key={d}>
                    <td>
                      <button type="button" className="lnk" aria-expanded={open === r.day} onClick={() => setOpen(open === r.day ? null : r.day)}>
                        {d}
                      </button>
                    </td>
                    <td>
                      <Pill v={r.status} />
                      {r.error ? <span className="small mut"> {r.error}</span> : null}
                    </td>
                    <td>{r.checked}</td>
                    <td>{r.repaired}</td>
                    <td>{r.issues.filter((i) => !(i.kind === 'MISSED_CAPTURE' && i.resolved)).length}</td>
                    <td>
                      {when(r.finishedAt ?? r.startedAt)} {r.trigger === 'ADMIN' ? <span className="small mut">(by an admin)</span> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {runs.data
        ?.filter((r) => r.day === open)
        .map((r) => (
          <Section key={r.day} title={`Findings for ${r.day.slice(0, 10)}`}>
            {r.issues.length === 0 ? (
              <p>Everything matches Razorpay.</p>
            ) : (
              <ul className="stack-sm" style={{ listStyle: 'none', padding: 0 }}>
                {r.issues.map((i, n) => {
                  const k = KIND[i.kind] ?? { label: i.kind, todo: '' };
                  return (
                    <li key={`${i.kind}-${i.razorpayPaymentId}-${n}`} className="card" style={{ padding: 14 }}>
                      <b>{k.label}</b>{' '}
                      {i.kind === 'MISSED_CAPTURE' ? <Pill v={i.resolved ? 'REPAIRED' : 'NOT_REPAIRED'} /> : null}
                      <div className="small">
                        Razorpay payment <code>{i.razorpayPaymentId}</code>
                        {i.razorpayOrderId ? (
                          <>
                            {' '}
                            · order <code>{i.razorpayOrderId}</code>
                          </>
                        ) : null}
                        {i.theirAmountPaise !== undefined ? ` · Razorpay ${rupees(i.theirAmountPaise)}` : ''}
                        {i.amountPaise !== undefined ? ` · ours ${rupees(i.amountPaise)}` : ''}
                        {i.orderId ? (
                          <>
                            {' '}
                            · <Link href={`/order/?id=${i.orderId}`}>open the order</Link>
                          </>
                        ) : null}
                      </div>
                      <p className="small mut" style={{ margin: '6px 0 0' }}>
                        {k.todo}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        ))}
    </>
  );
}
