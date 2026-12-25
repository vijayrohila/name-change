'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { day, ErrorNote, Loading, Pill, rupees } from '@naamsaathi/ui/staff/widgets';
import { useApi } from '@/lib/api';

interface Row { id: string; caseNo: string; service: { en: string; hi: string }; stateCode: string; workType: string; status: string; dueAt: string; payoutPaise: number }

/** Only this lawyer's own cases (the API filters by the logged-in lawyer). */
export default function Tasks() {
  const { call } = useApi();
  const [scope, setScope] = useState<'open' | 'closed'>('open');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(
    async (after: string | null) => {
      const r = await call<{ items: Row[]; nextCursor: string | null }>(`/lawyer/tasks?scope=${scope}&limit=30${after ? `&cursor=${encodeURIComponent(after)}` : ''}`);
      if (!r.ok) return setError(r.message);
      setRows((old) => [...(after ? (old ?? []) : []), ...r.data.items]);
      setCursor(r.data.nextCursor);
    },
    [call, scope],
  );
  useEffect(() => {
    setRows(null);
    void load(null);
  }, [load]);

  const overdue = (r: Row) => ['NEW', 'ACCEPTED', 'REJECTED'].includes(r.status) && new Date(r.dueAt).getTime() < Date.now();

  return (
    <>
      <h1>My cases</h1>
      <div className="seg" role="group" aria-label="Show" style={{ maxWidth: 360 }}>
        <button type="button" aria-pressed={scope === 'open'} onClick={() => setScope('open')}>
          To do
        </button>
        <button type="button" aria-pressed={scope === 'closed'} onClick={() => setScope('closed')}>
          Done
        </button>
      </div>
      <p className="small mut">You see only what each case needs. Customer phone numbers, emails and addresses are never shared with lawyers.</p>
      {error ? <ErrorNote text={error} /> : null}
      {!rows ? (
        <Loading />
      ) : !rows.length ? (
        <p className="empty">{scope === 'open' ? 'No open cases right now.' : 'Nothing finished yet.'}</p>
      ) : (
        <div className="card" style={{ padding: 8 }}>
          <table className="stack">
            <thead>
              <tr>
                <th scope="col">Case</th>
                <th scope="col">Work</th>
                <th scope="col">Status</th>
                <th scope="col">Due</th>
                <th scope="col">Payout</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td data-l="Case">
                    <Link href={`/task/?id=${r.id}`}>
                      <b>{r.caseNo}</b>
                    </Link>{' '}
                    <span className="small mut">
                      {r.service.en} · {r.stateCode}
                    </span>
                  </td>
                  <td data-l="Work">{r.workType}</td>
                  <td data-l="Status">
                    <Pill v={r.status} />
                  </td>
                  <td data-l="Due" className={overdue(r) ? 'late' : undefined}>
                    {day(r.dueAt)}
                    {overdue(r) ? ' (overdue)' : ''}
                  </td>
                  <td data-l="Payout">{rupees(r.payoutPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {cursor ? (
            <button type="button" className="btn light sm" style={{ margin: 10 }} onClick={() => load(cursor)}>
              Show more
            </button>
          ) : null}
        </div>
      )}
    </>
  );
}
