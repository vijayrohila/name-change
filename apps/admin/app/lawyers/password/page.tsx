'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { z } from 'zod';
import { ErrorNote, flash, FormError, Loading, PageHead, PasswordField, Section, SubmitButton, useConfirm, useForm } from '@/components/ui';
import { useApi, useLoad } from '@/lib/api';

/** Letters and digits that cannot be mistaken for each other when read out (no 0/O, 1/l/I). */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

/** A 12-character temporary password from the browser's secure random source (no modulo bias). */
function suggestPassword(length = 12): string {
  const out: string[] = [];
  const limit = 256 - (256 % ALPHABET.length);
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < limit && out.length < length) out.push(ALPHABET[b % ALPHABET.length]!);
    }
  }
  // grouped in threes so it is easy to read out: Abc-def-ghi-jkl
  return out.join('').replace(/(.{3})(?=.)/g, '$1-');
}

const resetForm = z
  .object({
    password: z.string().min(8, 'Use at least 8 characters').max(128),
    repeat: z.string(),
  })
  .refine((v) => v.repeat === v.password, { path: ['repeat'], message: 'The two passwords are not the same' });

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<Loading />}>
      <ResetPassword />
    </Suspense>
  );
}

function ResetPassword() {
  const id = useSearchParams()?.get('id') ?? '';
  const valid = /^[0-9a-f-]{36}$/i.test(id);
  const router = useRouter();
  const { call } = useApi();
  const confirm = useConfirm();
  // name and email only: no bank details, so opening this page is not a bank view
  const lawyer = useLoad<{ id: string; name: string | null; email: string | null; status: string }>(valid ? `/admin/lawyers/${id}/summary` : null);
  const f = useForm(resetForm, { password: '', repeat: '' });
  const [suggested, setSuggested] = useState('');
  const [copied, setCopied] = useState(false);

  if (!valid) return <ErrorNote text="No lawyer selected." />;
  if (lawyer.error) return <ErrorNote text={lawyer.error} />;
  if (!lawyer.data) return <Loading />;
  const l = lawyer.data;
  const name = l?.name ?? 'this lawyer';
  const back = `/lawyer/?id=${id}`;

  const suggest = () => {
    const p = suggestPassword();
    setSuggested(p);
    setCopied(false);
    f.reset({ password: p, repeat: p });
  };

  const save = f.submit(async (v) => {
    const ok = await confirm({
      title: `Reset ${name}’s password?`,
      text: (
        <>
          <p>They are signed out everywhere now and must set their own password at the next login.</p>
          <p>Give them the temporary password in person or on a call, never by email or chat.</p>
        </>
      ),
      confirmLabel: 'Yes, reset password',
      tone: 'danger',
    });
    if (!ok) return;
    const r = await call(`/admin/lawyers/${id}/password`, { method: 'POST', body: { password: v.password } });
    if (!r.ok) return f.setError('_form', r.message);
    flash(`${name}’s password is reset and they are signed out. Give them the temporary password in person; they set their own at the next login.`);
    router.push(back);
  });

  return (
    <div className="form-page">
      <PageHead title={`Reset password: ${name}`} back={{ href: back, label: name }}>
        <p className="small mut">
          For a lawyer who forgot their password. {l?.email ? <>They log in as <b>{l.email}</b>. </> : null}An email tells them the password was reset; the
          password itself is never sent.
        </p>
      </PageHead>
      <form onSubmit={save} noValidate>
        <Section title="Temporary password">
          <div className="form-grid">
            <PasswordField form={f} name="password" label="Temporary password" hint="At least 8 characters. They replace it at the next login." autoComplete="new-password" />
            <PasswordField form={f} name="repeat" label="Temporary password again" autoComplete="new-password" />
          </div>
          <div className="suggest-row">
            <button type="button" className="btn sm light" onClick={suggest}>
              Suggest a password
            </button>
            {suggested ? (
              <span className="suggested" aria-live="polite">
                <code>{suggested}</code>
                <button
                  type="button"
                  className="btn sm light"
                  onClick={async () => {
                    await navigator.clipboard?.writeText(suggested).catch(() => undefined);
                    setCopied(true);
                  }}
                >
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </span>
            ) : null}
          </div>
        </Section>
        <FormError form={f} />
        <div className="form-actions">
          <SubmitButton busy={f.busy}>Reset password</SubmitButton>
          <button type="button" className="btn light" onClick={() => router.push(back)}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
