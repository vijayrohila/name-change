'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import Link from 'next/link';
import { ActionButton, BackLink, ErrorNote, Flash, Loading, Pill, rupees, Section } from '@/components/ui';
import { useApi, useLoad } from '@/lib/api';

interface Lawyer {
  id: string;
  name: string | null;
  email: string | null;
  status: string;
  city: string;
  barCouncilNo: string;
  notaryRegNo: string | null;
  workTypes: string[];
  payoutPerTaskPaise: number;
  bank: { holder: string; accountNumber: string; ifsc: string } | null;
}

export default function LawyerPage() {
  return (
    <Suspense fallback={<Loading />}>
      <LawyerScreen />
    </Suspense>
  );
}

function LawyerScreen() {
  const id = useSearchParams()?.get('id') ?? '';
  const valid = /^[0-9a-f-]{36}$/i.test(id);
  const { call } = useApi();
  const l = useLoad<Lawyer>(valid ? `/admin/lawyers/${id}` : null);
  if (!valid) return <ErrorNote text="No lawyer selected." />;
  if (l.error) return <ErrorNote text={l.error} />;
  if (!l.data) return <Loading />;
  const d = l.data;
  const toggle = async () => {
    const r = await call(`/admin/lawyers/${id}/${d.status === 'ACTIVE' ? 'deactivate' : 'activate'}`, { method: 'POST' });
    await l.reload();
    return { ok: r.ok, message: r.ok ? undefined : r.message };
  };
  return (
    <>
      <BackLink href="/lawyers/" label="Lawyers" />
      <div className="panel-h">
        <h1 style={{ margin: 0 }}>
          {d.name} <Pill v={d.status} />
        </h1>
        <div className="page-actions">
          <Link className="btn sm light" href={`/lawyers/password/?id=${id}`}>
            Reset password
          </Link>
          <Link className="btn sm" href={`/lawyers/edit/?id=${id}`}>
            Edit lawyer
          </Link>
        </div>
      </div>
      <Flash />
      <Section title="Profile" actions={<ActionButton label={d.status === 'ACTIVE' ? 'Switch off' : 'Switch on'} confirm={d.status === 'ACTIVE' ? { title: `Switch off ${d.name ?? 'this lawyer'}?`, text: 'They are signed out everywhere and get no new work. Their finished work and payouts stay.', confirmLabel: 'Yes, switch off', tone: 'danger' } : { title: `Switch on ${d.name ?? 'this lawyer'}?`, text: 'They can log in and receive work again.', confirmLabel: 'Yes, switch on', tone: 'question' }} className="btn light sm" run={toggle} />}>
        <dl className="kv">
          <dt>Email</dt>
          <dd>{d.email}</dd>
          <dt>City</dt>
          <dd>{d.city}</dd>
          <dt>Bar Council no.</dt>
          <dd>{d.barCouncilNo}</dd>
          <dt>Notary no.</dt>
          <dd>{d.notaryRegNo ?? '–'}</dd>
          <dt>Work</dt>
          <dd>{d.workTypes.join(', ')}</dd>
          <dt>Usual fee per case</dt>
          <dd>{rupees(d.payoutPerTaskPaise)}</dd>
        </dl>
        <p className="small mut">Switching off ends the lawyer&apos;s sessions at once; open tasks stay for you to re-assign.</p>
      </Section>
      <Section title="Bank details">
        {d.bank ? (
          <dl className="kv">
            <dt>Holder</dt>
            <dd>{d.bank.holder}</dd>
            <dt>Account</dt>
            <dd className="mono">{d.bank.accountNumber}</dd>
            <dt>IFSC</dt>
            <dd className="mono">{d.bank.ifsc}</dd>
          </dl>
        ) : (
          <p className="empty">Not added.</p>
        )}
        <p className="small mut">Opening this page is recorded in the audit log.</p>
      </Section>
    </>
  );
}
