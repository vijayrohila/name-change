'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { ErrorNote, FilterCheck, FilterTabs, Loading, PageHead, Pill, rupees, TableSearch, when, Cols, TableScroll } from '@/components/ui';
import { useApi, useLoad } from '@/lib/api';

interface Row {
  id: string;
  caseNo: string;
  serviceId: string;
  planCode: string | null;
  serviceName: string;
  planName: string | null;
  stageLabel: string;
  state: string;
  stageKey: string;
  stateCode: string;
  totalPaise: number;
  paidPaise: number;
  lastActivityAt: string;
  createdAt: string;
  lawyer: { name: string | null; status: string } | null;
}
const NEEDS = { lawyer: 'Needs a lawyer', refund: 'Refund due', fee: 'Fee to approve' } as const;
const STATES = ['PAYMENT_PENDING', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED', 'REFUNDED'] as const;
const label = (s: string) => s.charAt(0) + s.slice(1).replace(/_/g, ' ').toLowerCase();
const DAY = 86_400_000;

export default function OrdersPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Orders />
    </Suspense>
  );
}

function Orders() {
  const { call } = useApi();
  const router = useRouter();
  const params = useSearchParams();
  const search = params?.get('q')?.trim() ?? '';
  const counts = useLoad<{ all: number; byState: Record<string, number> }>('/admin/order-counts');
  // the overview links here with ?state=…, ?needs=… or ?late=1
  const [tab, setTab] = useState(() => {
    const needs = params?.get('needs') ?? '';
    return needs in NEEDS ? `needs:${needs}` : ((STATES as readonly string[]).find((x) => x === params?.get('state')) ?? '');
  });
  const [rows, setRows] = useState<Row[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  // the box follows the address, so the top-bar search and this one stay in step
  const [typed, setTyped] = useState(search);
  useEffect(() => setTyped(search), [search]);
  const [onlyLate, setOnlyLate] = useState(() => params?.get('late') === '1');

  const load = useCallback(
    async (after: string | null) => {
      const q = new URLSearchParams({ limit: '50', ...(tab.startsWith('needs:') ? { needs: tab.slice(6) } : tab && { state: tab }), ...(search && { q: search }), ...(after && { cursor: after }) });
      const r = await call<{ items: Row[]; nextCursor: string | null }>(`/admin/orders?${q}`);
      if (!r.ok) return setError(r.message);
      setRows((old) => [...(after ? (old ?? []) : []), ...r.data.items]);
      setCursor(r.data.nextCursor);
    },
    [call, tab, search],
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
      <PageHead title="Orders">
        <p className="mut small">Every order, newest first. Search from the top bar by case number, or by the customer&apos;s full mobile number or email.</p>
      </PageHead>
      <FilterTabs
        label="Order status"
        value={tab}
        onChange={setTab}
        options={[['', 'All', counts.data?.all], ...Object.entries(NEEDS).map(([k, l]) => [`needs:${k}`, l] as const), ...STATES.map((s) => [s, label(s), counts.data?.byState[s] ?? (counts.data ? 0 : undefined)] as const)]}
      />
      {error ? <ErrorNote text={error} /> : null}
      <div className="card list-card">
        <div className="list-tools">
          <TableSearch
            id="order-search"
            label="Search orders"
            placeholder="Case no., full mobile or email"
            value={typed}
            onChange={setTyped}
            onSubmit={(v) => router.push(v ? `/orders/?q=${encodeURIComponent(v)}` : '/orders/')}
          />
          <FilterCheck id="late" label="Only no update for 5+ days" checked={onlyLate} onChange={setOnlyLate} />
        </div>
        {!rows ? (
          <Loading />
        ) : (
          <>
          <TableScroll minWidth={900}>
            <table className="stack fixed">
              <Cols widths={[100, null, 130, null, 150, 160, 130]} />
              <thead>
                <tr>
                  <th scope="col">Case</th>
                  <th scope="col">Service</th>
                  <th scope="col">Status</th>
                  <th scope="col">Step</th>
                  <th scope="col">Lawyer</th>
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
                      {r.serviceName}
                      {r.planName ? <span className="small mut"> · {r.planName}</span> : null}
                    </td>
                    <td data-l="Status">
                      <Pill v={r.state} />
                    </td>
                    <td data-l="Step">{r.stageLabel}</td>
                    <td data-l="Lawyer">
                      {r.lawyer ? r.lawyer.name : ['IN_PROGRESS', 'ON_HOLD'].includes(r.state) ? <span className="late">Not given yet</span> : '–'}
                      {r.lawyer?.status === 'NEW' ? <span className="small mut"> · not accepted yet</span> : null}
                      {r.lawyer?.status === 'SUBMITTED' ? <span className="small mut"> · fee to approve</span> : null}
                    </td>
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
          </TableScroll>
          {!shown.length ? <p className="empty">{search ? 'No order matches this search. Use the full case number, mobile number or email.' : 'No orders.'}</p> : null}
          {cursor ? (
            <button type="button" className="btn light sm more" onClick={() => load(cursor)}>
              Show more
            </button>
          ) : null}
          </>
        )}
      </div>
    </>
  );
}
