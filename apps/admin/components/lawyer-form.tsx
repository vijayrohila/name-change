'use client';

import { newLawyerSchema, updateLawyerSchema } from '@naamsaathi/shared';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { z } from 'zod';
import { CheckGroupField, flash, FormError, PasswordField, rupeesToPaise, rupeeText, Section, SubmitButton, TextField, useForm } from '@/components/ui';
import { useApi } from '@/lib/api';

/**
 * Add or edit a lawyer: one form, the same rules (the API checks them again with
 * newLawyerSchema / updateLawyerSchema). Editing never touches the password: the lawyer keeps their own.
 */

export const WORK_TYPES = [
  ['DRAFT', 'Drafting and legal review'],
  ['NOTARY', 'Notary'],
  ['STAMP', 'E-stamp'],
  ['NEWS', 'Newspaper'],
] as const;

export interface LawyerProfile {
  id: string;
  name: string | null;
  email: string | null;
  city: string;
  barCouncilNo: string;
  notaryRegNo: string | null;
  workTypes: string[];
  payoutPerTaskPaise: number;
  bank: { holder: string; accountNumber: string; ifsc: string } | null;
}

const registrationNo = (what: string) => z.string().trim().regex(/^[A-Za-z0-9/ .-]{3,40}$/, `${what}: 3 to 40 letters, digits, / . -`);

const lawyerForm = (withPassword: boolean) =>
  z
    .object({
      name: z.string().trim().min(2, 'Enter the full name').max(100),
      email: z.string().trim().min(1, 'Enter the email they will log in with').pipe(z.email('Enter a valid email address')),
      password: withPassword ? z.string().min(8, 'Use at least 8 characters').max(128) : z.string(),
      city: z.string().trim().min(2, 'Enter the city').max(60),
      barCouncilNo: registrationNo('Bar Council no.'),
      notaryRegNo: z.union([z.literal(''), registrationNo('Notary registration no.')]),
      rate: rupeeText({ min: 0, max: 10_000_000 }),
      workTypes: z.array(z.string()).min(1, 'Choose at least one kind of work'),
      holder: z.string().trim().max(100),
      accountNumber: z.union([z.literal(''), z.string().regex(/^\d{9,18}$/, '9 to 18 digits')]),
      ifsc: z.union([z.literal(''), z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'A valid IFSC code, like SBIN0001234')]),
    })
    .refine((l) => !l.workTypes.includes('NOTARY') || l.notaryRegNo !== '', { path: ['notaryRegNo'], message: 'Notary work needs the notary registration number' })
    .refine((l) => !(l.accountNumber || l.ifsc || l.holder.trim()) || l.holder.trim().length >= 2, { path: ['holder'], message: 'Enter the account holder, or leave all bank fields empty' })
    .refine((l) => !(l.holder.trim() || l.ifsc) || l.accountNumber !== '', { path: ['accountNumber'], message: 'Enter the account number, or leave all bank fields empty' })
    .refine((l) => !(l.holder.trim() || l.accountNumber) || l.ifsc !== '', { path: ['ifsc'], message: 'Enter the IFSC, or leave all bank fields empty' });

type Values = z.infer<ReturnType<typeof lawyerForm>>;

const EMPTY: Values = { name: '', email: '', password: '', city: '', barCouncilNo: '', notaryRegNo: '', rate: '300', workTypes: [], holder: '', accountNumber: '', ifsc: '' };

const fromProfile = (l: LawyerProfile): Values => ({
  name: l.name ?? '',
  email: l.email ?? '',
  password: '',
  city: l.city,
  barCouncilNo: l.barCouncilNo,
  notaryRegNo: l.notaryRegNo ?? '',
  rate: l.payoutPerTaskPaise % 100 ? (l.payoutPerTaskPaise / 100).toFixed(2) : String(l.payoutPerTaskPaise / 100),
  workTypes: l.workTypes,
  holder: l.bank?.holder ?? '',
  accountNumber: l.bank?.accountNumber ?? '',
  ifsc: l.bank?.ifsc ?? '',
});

export function LawyerForm({ lawyer }: { lawyer?: LawyerProfile }) {
  const { call } = useApi();
  const router = useRouter();
  const editing = Boolean(lawyer);
  const schema = useMemo(() => lawyerForm(!editing), [editing]);
  const f = useForm(schema, lawyer ? fromProfile(lawyer) : EMPTY);
  const back = lawyer ? `/lawyer/?id=${lawyer.id}` : '/lawyers/';

  const save = f.submit(async (v) => {
    const common = {
      email: v.email.trim(),
      name: v.name.trim(),
      city: v.city.trim(),
      barCouncilNo: v.barCouncilNo.trim(),
      workTypes: v.workTypes,
      payoutPerTaskPaise: rupeesToPaise(v.rate),
    };
    const bank = v.accountNumber ? { holder: v.holder.trim(), accountNumber: v.accountNumber, ifsc: v.ifsc.trim() } : null;
    const body = editing
      ? updateLawyerSchema.safeParse({ ...common, notaryRegNo: v.notaryRegNo.trim() || null, bank })
      : newLawyerSchema.safeParse({ ...common, password: v.password, ...(v.notaryRegNo && { notaryRegNo: v.notaryRegNo.trim() }), ...(bank && { bank }) });
    if (!body.success) return f.setError('_form', body.error.issues[0]?.message ?? 'Please check the form');

    const r = await call<{ changed?: boolean }>(editing ? `/admin/lawyers/${lawyer!.id}` : '/admin/lawyers', { method: editing ? 'PATCH' : 'POST', body: body.data });
    if (!r.ok) {
      if (r.code === 'EMAIL_TAKEN') return f.setError('email', 'An account with this email already exists');
      if (r.code === 'LAWYER_EXISTS') return f.setError('barCouncilNo', 'A lawyer with this registration number already exists');
      return f.setError('_form', r.message);
    }
    flash(
      editing
        ? r.data.changed === false
          ? 'Nothing was changed.'
          : `${common.name}: changes saved.${common.email !== lawyer!.email ? ' They log in with the new email from now on.' : ''}`
        : `${common.name} added. Share the first password in person; they replace it at their first login.`,
    );
    router.push(back);
  });

  return (
    <form onSubmit={save} noValidate>
      <Section title="Login">
        <div className="form-grid">
          <TextField form={f} name="name" label="Full name" autoComplete="off" maxLength={100} />
          <TextField form={f} name="email" label="Email (login)" type="email" autoComplete="off" hint={editing ? 'Changing it changes where their login codes go.' : undefined} />
          {editing ? null : (
            <PasswordField form={f} name="password" label="First password" hint="At least 8 characters. They replace it at their first login." autoComplete="new-password" />
          )}
        </div>
      </Section>
      <Section title="Work">
        <div className="form-grid">
          <TextField form={f} name="city" label="City" maxLength={60} />
          <TextField form={f} name="barCouncilNo" label="Bar Council no." maxLength={40} />
          <TextField form={f} name="notaryRegNo" label="Notary registration no." hint="Needed for notary work." maxLength={40} />
          <TextField form={f} name="rate" label="Usual fee per case (₹)" inputMode="decimal" hint={editing ? 'Applies to cases given from now on.' : undefined} />
        </div>
        <CheckGroupField form={f} name="workTypes" label="Work they handle" options={WORK_TYPES} />
      </Section>
      <Section title="Bank account for payouts (optional)">
        <div className="form-grid">
          <TextField form={f} name="holder" label="Account holder" maxLength={100} />
          <TextField form={f} name="accountNumber" label="Account number" inputMode="numeric" maxLength={18} />
          <TextField form={f} name="ifsc" label="IFSC" maxLength={11} />
        </div>
        {editing ? <p className="small mut">Empty all three fields to remove the bank details.</p> : null}
      </Section>
      <FormError form={f} />
      <div className="form-actions">
        <SubmitButton busy={f.busy}>{editing ? 'Save changes' : 'Save lawyer'}</SubmitButton>
        <button type="button" className="btn light" onClick={() => router.push(back)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
