'use client';

import { newLawyerSchema } from '@naamsaathi/shared';
import Link from 'next/link';
import { useState } from 'react';
import { ErrorNote, Loading, Pill, rupees, Section } from '@/components/ui';
import { useApi, useLoad } from '@/lib/api';

interface Row { id: string; name: string | null; status: string; city: string; workTypes: string[]; payoutPerTaskPaise: number; openTasks: number }
const TYPES = ['DRAFT', 'NOTARY', 'STAMP', 'NEWS'] as const;
const EMPTY = { email: '', name: '', password: '', city: '', barCouncilNo: '', notaryRegNo: '', rate: '300', holder: '', accountNumber: '', ifsc: '' };

export default function Lawyers() {
  const { call } = useApi();
  const [type, setType] = useState('');
  const list = useLoad<{ items: Row[] }>(`/admin/lawyers?limit=50${type ? `&workType=${type}` : ''}`);
  const [f, setF] = useState(EMPTY);
  const [work, setWork] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const body = {
      email: f.email,
      name: f.name,
      password: f.password,
      city: f.city,
      barCouncilNo: f.barCouncilNo,
      ...(f.notaryRegNo && { notaryRegNo: f.notaryRegNo }),
      workTypes: work,
      payoutPerTaskPaise: Math.round(Number(f.rate) * 100),
      ...(f.accountNumber && { bank: { holder: f.holder, accountNumber: f.accountNumber, ifsc: f.ifsc } }),
    };
    const check = newLawyerSchema.safeParse(body);
    if (!check.success) return setMsg({ ok: false, text: check.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(' · ') });
    const r = await call('/admin/lawyers', { method: 'POST', body: check.data });
    if (!r.ok) return setMsg({ ok: false, text: r.message });
    setF(EMPTY);
    setWork([]);
    setMsg({ ok: true, text: 'Lawyer added. Share the first password in person; they change it after logging in.' });
    await list.reload();
  }

  const inp = (k: keyof typeof EMPTY, label: string, type = 'text') => (
    <div>
      <label htmlFor={`l-${k}`}>{label}</label>
      <input id={`l-${k}`} type={type} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} autoComplete="off" />
    </div>
  );

  return (
    <>
      <h1>Lawyers</h1>
      <div className="filters">
        <label htmlFor="wt" className="visually-hidden">
          Work type
        </label>
        <select id="wt" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">All work types</option>
          {TYPES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </div>
      {list.error ? <ErrorNote text={list.error} /> : null}
      {!list.data ? (
        <Loading />
      ) : (
        <div className="card" style={{ padding: 8, marginBottom: 18 }}>
          <table className="stack">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">City</th>
                <th scope="col">Work</th>
                <th scope="col">Rate</th>
                <th scope="col">Open tasks</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((l) => (
                <tr key={l.id}>
                  <td data-l="Name">
                    <Link href={`/lawyer/?id=${l.id}`}>{l.name}</Link>
                  </td>
                  <td data-l="City">{l.city}</td>
                  <td data-l="Work">{l.workTypes.join(', ')}</td>
                  <td data-l="Rate">{rupees(l.payoutPerTaskPaise)}</td>
                  <td data-l="Open tasks">{l.openTasks}</td>
                  <td data-l="Status">
                    <Pill v={l.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.data.items.length ? <p className="empty">No lawyers yet.</p> : null}
        </div>
      )}

      <Section title="Add a lawyer">
        <p className="small mut">Check the Bar Council enrolment (and notary registration for notary work) before adding. Only the admin adds lawyers.</p>
        <form onSubmit={add}>
          <div className="inline-form">
            {inp('name', 'Full name')}
            {inp('email', 'Email (login)', 'email')}
            {inp('password', 'First password (12+ characters)', 'password')}
          </div>
          <div className="inline-form">
            {inp('city', 'City')}
            {inp('barCouncilNo', 'Bar Council no.')}
            {inp('notaryRegNo', 'Notary registration no. (for notary work)')}
            {inp('rate', 'Payout per task (₹)')}
          </div>
          <fieldset style={{ border: 0, padding: 0, margin: '12px 0' }}>
            <legend style={{ fontWeight: 600 }}>Work they handle</legend>
            <div className="row">
              {TYPES.map((t) => (
                <label key={t} className="chk" style={{ marginTop: 0 }}>
                  <input type="checkbox" checked={work.includes(t)} onChange={(e) => setWork(e.target.checked ? [...work, t] : work.filter((x) => x !== t))} />
                  <span>{t}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="inline-form">
            {inp('holder', 'Bank: account holder (optional)')}
            {inp('accountNumber', 'Bank: account number')}
            {inp('ifsc', 'Bank: IFSC')}
          </div>
          <button type="submit" className="btn sm" style={{ marginTop: 12 }}>
            Save lawyer
          </button>
        </form>
        {msg ? (
          <p className={`alert ${msg.ok ? 'ok' : 'bad'}`} role="status">
            {msg.text}
          </p>
        ) : null}
      </Section>
    </>
  );
}
