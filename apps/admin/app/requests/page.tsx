'use client';

import Link from 'next/link';
import { useState } from 'react';
import { day, ErrorNote, Loading, Pill } from '@/components/ui';
import { useLoad } from '@/lib/api';

interface Row { id: string; userId: string; type: string; status: string; dueAt: string; createdAt: string; closedAt: string | null; overdue: boolean }

export default function Requests() {
  const [status, setStatus] = useState('OPEN');
  const list = useLoad<{ items: Row[] }>(`/admin/data-requests?limit=50${status ? `&status=${status}` : ''}`);
  return (
    <>
      <h1>Privacy requests (DPDP)</h1>
      <p className="mut">Answer within 30 days (the Rules allow at most 90 for a grievance). Soonest due first.</p>
      <div className="filters">
        <label htmlFor="rs" className="visually-hidden">
          Status
        </label>
        <select id="rs" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="OPEN">Open</option>
          <option value="IN_PROGRESS">In progress</option>
          <option value="CLOSED">Closed</option>
          <option value="">All</option>
        </select>
      </div>
      {list.error ? <ErrorNote text={list.error} /> : null}
      {!list.data ? (
        <Loading />
      ) : (
        <div className="card" style={{ padding: 8 }}>
          <table className="stack">
            <thead>
              <tr>
                <th scope="col">Type</th>
                <th scope="col">Received</th>
                <th scope="col">Due</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((r) => (
                <tr key={r.id}>
                  <td data-l="Type">
                    <Link href={`/request/?id=${r.id}`}>{r.type.toLowerCase()}</Link>
                  </td>
                  <td data-l="Received">{day(r.createdAt)}</td>
                  <td data-l="Due" className={r.overdue ? 'late' : undefined}>
                    {day(r.dueAt)}
                    {r.overdue ? ' (overdue)' : ''}
                  </td>
                  <td data-l="Status">
                    <Pill v={r.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.data.items.length ? <p className="empty">No requests.</p> : null}
        </div>
      )}
    </>
  );
}
