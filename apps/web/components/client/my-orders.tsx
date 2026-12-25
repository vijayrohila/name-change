'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { Dictionary } from '@/lib/dictionaries';
import { formatDate, pick, rupees } from '@/lib/i18n';
import { useApi, useHref } from './api-context';

interface Row {
  id: string;
  caseNo: string;
  service: { id: string; nameEn: string; nameHi: string };
  state: string;
  totalPaise: number;
  paidPaise: number;
  createdAt: string;
}

export function MyOrders({ t }: { t: Dictionary }) {
  const { call, lang } = useApi();
  const to = useHref();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(
    async (after: string | null) => {
      const r = await call<{ items: Row[]; nextCursor: string | null }>(`/customer/orders?limit=20${after ? `&cursor=${encodeURIComponent(after)}` : ''}`);
      if (!r.ok) return setError(true);
      setRows((old) => [...(after ? (old ?? []) : []), ...r.data.items]);
      setCursor(r.data.nextCursor);
    },
    [call],
  );
  useEffect(() => {
    void load(null);
  }, [load]);

  if (error) return <p className="alert bad">{t.errorP}</p>;
  if (!rows) {
    return (
      <p role="status">
        <span className="spinner" aria-hidden /> {t.loading}
      </p>
    );
  }
  if (!rows.length) {
    return (
      <div className="card" style={{ padding: 24 }}>
        <p>{t.noOrders}</p>
        <Link className="btn" href={to('/services')}>
          {t.newOrder}
        </Link>
      </div>
    );
  }
  return (
    <div className="card" style={{ padding: 8 }}>
      <table className="stack">
        <thead>
          <tr>
            <th scope="col">{t.orderL}</th>
            <th scope="col">{t.lSvc}</th>
            <th scope="col">{t.orderedOn}</th>
            <th scope="col">{t.total}</th>
            <th scope="col">
              <span className="visually-hidden">{t.viewOrder}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => (
            <tr key={o.id}>
              <td data-l={t.orderL}>
                <b>{o.caseNo}</b>
                <br />
                <span className="pill">{(t.stateLabels as Record<string, string>)[o.state] ?? o.state}</span>
              </td>
              <td data-l={t.lSvc}>{pick({ en: o.service.nameEn, hi: o.service.nameHi }, lang)}</td>
              <td data-l={t.orderedOn}>{formatDate(o.createdAt, lang)}</td>
              <td data-l={t.total}>
                {rupees(o.totalPaise, lang)}
                {o.paidPaise < o.totalPaise ? (
                  <span className="small mut" style={{ display: 'block' }}>
                    {t.paidL}: {rupees(o.paidPaise, lang)}
                  </span>
                ) : null}
              </td>
              <td>
                <Link className="btn sm light" href={to(`/my-orders/${o.id}`)}>
                  {t.viewOrder}
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {cursor ? (
        <button type="button" className="btn light" style={{ margin: 12 }} onClick={() => load(cursor)}>
          {t.loadMore}
        </button>
      ) : null}
    </div>
  );
}
