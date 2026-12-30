'use client';

import { LawyerForm } from '@/components/lawyer-form';
import { PageHead } from '@/components/ui';

export default function NewLawyer() {
  return (
    <div className="form-page">
      <PageHead title="Add a lawyer" back={{ href: '/lawyers/', label: 'Lawyers' }}>
        <p className="small mut">Check the Bar Council enrolment (and notary registration for notary work) before adding. Only the admin adds lawyers.</p>
      </PageHead>
      <LawyerForm />
    </div>
  );
}
