'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ErrorNote, Loading, Pill, rupees, when } from '@/components/ui';
import { useApi } from '@/lib/api';

interface Row {
  id: string;
  caseNo: string;
  serviceId: string;
  planCode: string | null;
  state: string;
  stageKey: string;
  stateCode: string;
  totalPaise: number;
  paidPaise: number;
  lastActivityAt: string;
  createdAt: string;
}
const STATES = ['', 'PAYMENT_PENDING', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED', 'REFUNDED'];
const DAY = 86_400_000;

export default function Orders() {
  const { call } = useApi();
  const [state, setState] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [onlyLate, setOnlyLate] = useState(false);

  const load = useCallback(
    async (after: string | null) => {
      const q = new URLSearchParams({ limit: '50', ...(state && { state }), ...(after && { cursor: after }) });
      const r = await call<{ items: Row[]; nextCursor: string | null }>(`/admin/orders?${q}`);
      if (!r.ok) return setError(r.message);
      setRows((old) => [...(after ? (old ?? []) : []), ...r.data.items]);
      setCursor(r.data.nextCursor);
    },
    [call, state],
  );
  useEffect(() => {
    setRows(null);
    void load(null);
  }, [load]);

  const open = (s: string) => ['PAYMENT_PENDING', 'IN_PROGRESS', 'ON_HOLD'].includes(s);
  const late = (r: Row) => open(r.state) && Date.now() - new Date(r.lastActivityAt).getTime() > 5 * DAY;
  const shown = (rows ?? []).filter((r) => !onlyLate || late(r));

  return (
    <>
      <h1>Orders</h1>
      <div className="filters">
        <label htmlFor="st" className="visually-hidden">
          Status
        </label>
        <select id="st" value={state} onChange={(e) => setState(e.target.value)}>
          {STATES.map((s) => (
            <option key={s} value={s}>
              {s ? s.replace(/_/g, ' ').toLowerCase() : 'All statuses'}
            </option>
          ))}
        </select>
        <label className="chk" style={{ marginTop: 0 }}>
          <input type="checkbox" checked={onlyLate} onChange={(e) => setOnlyLate(e.target.checked)} />
          <span>Only no update for 5+ days</span>
        </label>
      </div>
      {error ? <ErrorNote text={error} /> : null}
      {!rows ? (
        <Loading />
      ) : (
        <div className="card" style={{ padding: 8 }}>
          <table className="stack">
            <thead>
              <tr>
                <th scope="col">Case</th>
                <th scope="col">Service</th>
                <th scope="col">Status</th>
                <th scope="col">Step</th>
                <th scope="col">State</th>
                <th scope="col">Paid / total</th>
                <th scope="col">Last activity</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td data-l="Case">
                    <Link href={`/order/?id=${r.id}`}>
                      <b>{r.caseNo}</b>
                    </Link>
                  </td>
                  <td data-l="Service">
                    {r.serviceId}
                    {r.planCode ? ` · ${r.planCode}` : ''}
                  </td>
                  <td data-l="Status">
                    <Pill v={r.state} />
                  </td>
                  <td data-l="Step" className="mono">
                    {r.stageKey}
                  </td>
                  <td data-l="State">{r.stateCode}</td>
                  <td data-l="Paid / total">
                    {rupees(r.paidPaise)} / {rupees(r.totalPaise)}
                  </td>
                  <td data-l="Last activity" className={late(r) ? 'late' : undefined}>
                    {when(r.lastActivityAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!shown.length ? <p className="empty">No orders.</p> : null}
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
