'use client';

import Link from 'next/link';
import { useState } from 'react';
import { EmailText, ErrorNote, FilterSelect, FilterTabs, Flash, Loading, PageHead, rupees, TableSearch, Toggle, useConfirm, useTableSearch, Cols, TableScroll } from '@/components/ui';
import { useApi, useLoad } from '@/lib/api';

interface Row { id: string; name: string | null; email: string | null; status: string; city: string; barCouncilNo: string; notaryRegNo: string | null; workTypes: string[]; payoutPerTaskPaise: number; openTasks: number }
const TYPES = [
  ['DRAFT', 'Drafting and legal review'],
  ['NOTARY', 'Notary'],
  ['STAMP', 'E-stamp'],
  ['NEWS', 'Newspaper'],
] as const;
export default function Lawyers() {
  const { call } = useApi();
  const [type, setType] = useState('');
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const q = new URLSearchParams({ limit: '200', status, ...(type && { workType: type }) });
  const list = useLoad<{ items: Row[] }>(`/admin/lawyers?${q}`);
  const counts = useLoad<{ ACTIVE: number; INACTIVE: number }>('/admin/lawyer-counts');
  const [notice, setNotice] = useState('');
  const search = useTableSearch(list.data?.items, (l) => [l.name, l.email, l.city, l.barCouncilNo, l.notaryRegNo, ...l.workTypes]);

  /** Switching off ends their sessions and stops new work; their past work and payouts stay. */
  const switchTo = async (l: Row, active: boolean) => {
    const r = await call(`/admin/lawyers/${l.id}/${active ? 'activate' : 'deactivate'}`, { method: 'POST' });
    if (r.ok) setNotice(active ? `${l.name} is switched on again. Find them under Active.` : `${l.name} is switched off. Find them under Inactive.`);
    await Promise.all([list.reload(), counts.reload()]);
    return r.ok ? null : r.message;
  };

  return (
    <>
      <PageHead title="Lawyers" action={{ href: '/lawyers/new/', label: 'Add lawyer' }} />
      <Flash />
      <FilterTabs
        label="Lawyer status"
        value={status}
        onChange={(v) => {
          setNotice('');
          setStatus(v as 'ACTIVE' | 'INACTIVE');
        }}
        options={[
          ['ACTIVE', 'Active', counts.data?.ACTIVE],
          ['INACTIVE', 'Inactive', counts.data?.INACTIVE],
        ]}
      />
      {notice ? (
        <p className="alert ok" role="status">
          {notice}
        </p>
      ) : null}
      {list.error ? <ErrorNote text={list.error} /> : null}
      {!list.data ? (
        <Loading />
      ) : (
        <div className="card list-card">
          <div className="list-tools">
            <TableSearch
              id="lawyer-search"
              label="Search lawyers"
              placeholder="Name, email, city or Bar Council no."
              value={search.query}
              onChange={search.setQuery}
              shown={search.shown.length}
              total={search.total}
            />
            <FilterSelect id="wt" label="Work type" value={type} onChange={setType} options={[['', 'All work types'], ...TYPES]} />
          </div>
          <TableScroll minWidth={900}>
            <table className="stack fixed">
              <Cols widths={[null, null, 120, null, 100, 110, 84, 84]} />
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">City</th>
                  <th scope="col">Work</th>
                  <th scope="col">Rate</th>
                  <th scope="col">Open tasks</th>
                  <th scope="col">Active</th>
                  <th scope="col">
                    <span className="visually-hidden">Edit</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {search.shown.map((l) => (
                  <tr key={l.id}>
                    <td data-l="Name">
                      <Link href={`/lawyer/?id=${l.id}`}>{l.name}</Link>
                    </td>
                    <td data-l="Email" className="email-cell">
                      {l.email ? <a href={`mailto:${l.email}`}><EmailText email={l.email} /></a> : '–'}
                    </td>
                    <td data-l="City">{l.city}</td>
                    <td data-l="Work">{l.workTypes.join(', ')}</td>
                    <td data-l="Rate">{rupees(l.payoutPerTaskPaise)}</td>
                    <td data-l="Open tasks">{l.openTasks}</td>
                    <td data-l="Active">
                      <ActiveToggle l={l} switchTo={switchTo} />
                    </td>
                    <td>
                      <Link className="btn sm light" href={`/lawyers/edit/?id=${l.id}`} aria-label={`Edit ${l.name ?? 'lawyer'}`}>
                        Edit
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
          {!search.shown.length ? (
            search.searching ? (
              <p className="empty">No lawyer matches “{search.query.trim()}”.</p>
            ) : status === 'INACTIVE' ? (
              <p className="empty">No lawyer is switched off.</p>
            ) : type ? (
              <p className="empty">No active lawyer does this kind of work.</p>
            ) : (
              <p className="empty">
                No lawyers yet. <Link href="/lawyers/new/">Add the first lawyer</Link>.
              </p>
            )
          ) : null}
          <p className="small mut list-note">Switching a lawyer off signs them out everywhere and stops new work. Their finished work and payouts stay.</p>
        </div>
      )}
    </>
  );
}

/** The on/off switch of one lawyer; switching off asks first in the confirmation popup. */
function ActiveToggle({ l, switchTo }: { l: Row; switchTo: (l: Row, active: boolean) => Promise<string | null> }) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const on = l.status === 'ACTIVE';
  const change = async (active: boolean) => {
    const ok = await confirm(
      active
        ? { title: `Switch on ${l.name ?? 'this lawyer'}?`, text: 'They can log in and receive work again.', confirmLabel: 'Yes, switch on', tone: 'question' }
        : {
            title: `Switch off ${l.name ?? 'this lawyer'}?`,
            text: (
              <>
                <p>They are signed out everywhere and get no new work. Their finished work and payouts stay.</p>
                {l.openTasks ? <p>{l.openTasks} open case(s) stay with them: take them back and give them to another lawyer.</p> : null}
              </>
            ),
            confirmLabel: 'Yes, switch off',
            tone: 'danger',
          },
    );
    if (!ok) return;
    setBusy(true);
    setError('');
    const err = await switchTo(l, active);
    setBusy(false);
    if (err) setError(err);
  };
  return (
    <div className="toggle-cell">
      <Toggle checked={on} disabled={busy} label={`${l.name ?? 'Lawyer'} is active`} onChange={(next) => void change(next)} />
      {busy ? <span className="toggle-text">Saving…</span> : null}
      {error ? (
        <span className="err small" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
