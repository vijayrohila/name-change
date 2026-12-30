'use client';

import { newAdminSchema } from '@naamsaathi/shared';
import { useRouter } from 'next/navigation';
import { flash, FormError, PageHead, PasswordField, Section, SubmitButton, TextField, useForm } from '@/components/ui';
import { useApi } from '@/lib/api';

export default function NewAdmin() {
  const { call } = useApi();
  const router = useRouter();
  const f = useForm(newAdminSchema, { name: '', email: '', password: '' });
  const save = f.submit(async (v) => {
    const r = await call('/admin/admins', { method: 'POST', body: v });
    if (!r.ok) return r.code === 'EMAIL_TAKEN' ? f.setError('email', 'An account with this email already exists') : f.setError('_form', r.message);
    flash(`${v.name.trim()} added. Give them the first password in person, not by email or chat.`);
    router.push('/admins/');
  });

  return (
    <div className="form-page">
      <PageHead title="Add an admin" back={{ href: '/admins/', label: 'Admins' }}>
        <p className="small mut">They set their own password at the first login, and every login also needs a code sent to their email.</p>
      </PageHead>
      <form onSubmit={save} noValidate>
        <Section title="Account">
          <div className="form-grid">
            <TextField form={f} name="name" label="Name" autoComplete="off" maxLength={100} />
            <TextField form={f} name="email" label="Work email" type="email" autoComplete="off" />
            <PasswordField form={f} name="password" label="First password" hint="At least 8 characters. They replace it at their first login." autoComplete="new-password" />
          </div>
        </Section>
        <FormError form={f} />
        <div className="form-actions">
          <SubmitButton busy={f.busy}>Add admin</SubmitButton>
          <button type="button" className="btn light" onClick={() => router.push('/admins/')}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
