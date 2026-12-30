'use client';

import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { flash, FormError, PageHead, rupees, Section, SelectField, SubmitButton, TextField, useForm } from '@/components/ui';
import { useApi, useLoad } from '@/lib/api';

/** A new payout: the lawyer and a period that ends after it starts. */
const newPayout = z
  .object({ lawyerId: z.string().min(1, 'Choose a lawyer'), periodStart: z.iso.date('Choose the first day'), periodEnd: z.iso.date('Choose the last day') })
  .refine((p) => p.periodEnd >= p.periodStart, { path: ['periodEnd'], message: 'The last day is before the first day' });

const ist = (offsetDays = 0) => new Date(Date.now() + 5.5 * 3_600_000 - offsetDays * 86_400_000).toISOString().slice(0, 10);

export default function NewPayout() {
  const { call } = useApi();
  const router = useRouter();
  const lawyers = useLoad<{ items: { id: string; name: string | null; city: string }[] }>('/admin/lawyers?limit=50');
  const f = useForm(newPayout, { lawyerId: '', periodStart: ist(15), periodEnd: ist(0) });
  const save = f.submit(async (v) => {
    const r = await call<{ amountPaise?: number }>('/admin/payouts', { method: 'POST', body: v });
    if (!r.ok) return f.setError('_form', r.message);
    flash(`Payout created${typeof r.data?.amountPaise === 'number' ? ` for ${rupees(r.data.amountPaise)}` : ''}. Mark it paid with the bank reference once the transfer is done.`);
    router.push('/payouts/');
  });

  return (
    <div className="form-page">
      <PageHead title="New payout" back={{ href: '/payouts/', label: 'Payouts' }}>
        <p className="small mut">Collects the lawyer&apos;s approved work in the period that is not paid yet (sample schedule: 1st and 15th).</p>
      </PageHead>
      <form onSubmit={save} noValidate>
        <Section title="Lawyer and period">
          <div className="form-grid">
            <SelectField form={f} name="lawyerId" label="Lawyer" placeholder="Choose…" options={(lawyers.data?.items ?? []).map((l) => [l.id, `${l.name} · ${l.city}`] as const)} />
            <TextField form={f} name="periodStart" label="From" type="date" max={ist(0)} />
            <TextField form={f} name="periodEnd" label="To" type="date" max={ist(0)} />
          </div>
        </Section>
        <FormError form={f} />
        <div className="form-actions">
          <SubmitButton busy={f.busy}>Create payout</SubmitButton>
          <button type="button" className="btn light" onClick={() => router.push('/payouts/')}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
