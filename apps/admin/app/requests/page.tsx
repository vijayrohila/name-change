'use client';

import Link from 'next/link';
import { useState } from 'react';
import { day, ErrorNote, FilterSelect, Loading, PageHead, Pill, TableSearch, useTableSearch, Cols, TableScroll } from '@/components/ui';
import { useLoad } from '@/lib/api';

interface Row { id: string; userId: string; type: string; status: string; dueAt: string; createdAt: string; closedAt: string | null; overdue: boolean }

export default function Requests() {
  const [status, setStatus] = useState('OPEN');
  const list = useLoad<{ items: Row[] }>(`/admin/data-requests?limit=50${status ? `&status=${status}` : ''}`);
  // customers are not named in this list (privacy): it is found by kind, status and dates
  const search = useTableSearch(list.data?.items, (r) => [r.type.toLowerCase(), r.status.replace(/_/g, ' ').toLowerCase(), r.overdue ? 'overdue' : null, day(r.createdAt), day(r.dueAt)]);
  return (
    <>
      <PageHead title="Privacy requests (DPDP)">
        <p className="mut small">Answer within 30 days (the Rules allow at most 90 for a grievance). Soonest due first.</p>
      </PageHead>
      {list.error ? <ErrorNote text={list.error} /> : null}
      {!list.data ? (
        <Loading />
      ) : (
        <div className="card list-card">
          <div className="list-tools">
            <TableSearch id="request-search" label="Search privacy requests" placeholder="Kind, status or date (e.g. overdue, Dec)" value={search.query} onChange={search.setQuery} shown={search.shown.length} total={search.total} note={list.data.items.length >= 50 ? 'first 50' : undefined} />
            <FilterSelect id="rs" label="Status" value={status} onChange={setStatus} options={[['OPEN', 'Open'], ['IN_PROGRESS', 'In progress'], ['CLOSED', 'Closed'], ['', 'All']]} />
          </div>
          <TableScroll minWidth={700}>
            <table className="stack fixed">
              <Cols widths={[null, 160, 190, 140]} />
              <thead>
                <tr>
                  <th scope="col">Type</th>
                  <th scope="col">Received</th>
                  <th scope="col">Due</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {search.shown.map((r) => (
                  <tr key={r.id}>
                    <td data-l="Type">
                      <Link href={`/request/?id=${r.id}`}>{r.type.charAt(0) + r.type.slice(1).toLowerCase()}</Link>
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
          </TableScroll>
          {!search.shown.length ? <p className="empty">{search.searching ? `No request matches “${search.query.trim()}”.` : 'No requests.'}</p> : null}
        </div>
      )}
    </>
  );
}
