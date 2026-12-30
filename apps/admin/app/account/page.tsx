'use client';

import { Section } from '@/components/ui';
import { ChangePasswordForm } from '@/lib/api';

export default function Account() {
  return (
    <>
      <h1>Account</h1>
      <Section title="Change password">
        <ChangePasswordForm />
      </Section>
    </>
  );
}
