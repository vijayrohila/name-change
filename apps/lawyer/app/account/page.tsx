'use client';

import { Loading, rupees, Section } from '@naamsaathi/ui/staff/widgets';
import { ChangePasswordForm, useLoad } from '@/lib/api';

interface Me { id: string; profile: { city: string; workTypes: string[]; payoutPerTaskPaise: number } | null }

export default function Account() {
  const me = useLoad<Me>('/lawyer/me');
  return (
    <>
      <h1>Profile</h1>
      <Section title="Your details">
        {!me.data ? (
          <Loading />
        ) : me.data.profile ? (
          <dl className="kv">
            <dt>City</dt>
            <dd>{me.data.profile.city}</dd>
            <dt>Work you handle</dt>
            <dd>{me.data.profile.workTypes.join(', ')}</dd>
            <dt>Payout per case</dt>
            <dd>{rupees(me.data.profile.payoutPerTaskPaise)}</dd>
          </dl>
        ) : null}
        <p className="small mut">To change these or your bank details, contact the NaamSaathi team.</p>
      </Section>
      <Section title="Change password">
        <ChangePasswordForm />
      </Section>
    </>
  );
}
