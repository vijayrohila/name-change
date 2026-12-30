'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { LawyerForm, type LawyerProfile } from '@/components/lawyer-form';
import { ErrorNote, Loading, PageHead } from '@/components/ui';
import { useLoad } from '@/lib/api';

export default function EditLawyerPage() {
  return (
    <Suspense fallback={<Loading />}>
      <EditLawyer />
    </Suspense>
  );
}

function EditLawyer() {
  const id = useSearchParams()?.get('id') ?? '';
  const valid = /^[0-9a-f-]{36}$/i.test(id);
  // the same audited read as the lawyer page (it carries the bank details)
  const l = useLoad<LawyerProfile>(valid ? `/admin/lawyers/${id}` : null);
  if (!valid) return <ErrorNote text="No lawyer selected." />;
  if (l.error) return <ErrorNote text={l.error} />;
  if (!l.data) return <Loading />;
  return (
    <div className="form-page">
      <PageHead title={`Edit ${l.data.name ?? 'lawyer'}`} back={{ href: `/lawyer/?id=${id}`, label: l.data.name ?? 'Lawyer' }}>
        <p className="small mut">The password is not changed here: the lawyer keeps their own. Every change is recorded in the audit log.</p>
      </PageHead>
      <LawyerForm key={id} lawyer={l.data} />
    </div>
  );
}
