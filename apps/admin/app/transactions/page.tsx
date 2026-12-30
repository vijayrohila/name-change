'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Stat } from '@naamsaathi/ui/staff/overview';
import { ActionButton, Cols, ErrorNote, FilterTabs, Loading, PageHead, Pill, rupees, TableScroll, TableSearch, when } from '@/components/ui';
import { downloadFile, useApi } from '@/lib/api';

interface Row {
  id: string;
  type: 'PAYMENT' | 'REFUND';
  kind: string;
  status: string;
  amountPaise: number;
  method: string | null;
  reference: string | null;
  invoiceNo: string | null;
  failureCode: string | null;
  refundDue: boolean;
  orderId: string;
  caseNo: string;
  at: string;
}
interface Totals { receivedPaise: number; received: number; refundedPaise: number; refunds: number; netPaise: number }

const TABS = [
  ['', 'All'],
  ['paid', 'Received'],
  ['refund', 'Refunds'],
  ['failed', 'Failed'],
  ['unfinished', 'Not completed'],
] as const;
const KIND: Record<string, string> = { FULL: 'Full payment', ADVANCE: 'Advance', BALANCE: 'Balance', REFUND: 'Refund' };
const METHOD: Record<string, string> = { upi: 'UPI', card: 'Card', netbanking: 'Net banking', wallet: 'Wallet', emi: 'EMI', paylater: 'Pay later' };

/** India-time day, `back` days ago ("YYYY-MM-DD"). */
const day = (back = 0) => new Date(Date.now() + 5.5 * 3_600_000 - back * 86_400_000).toISOString().slice(0, 10);

export default function Transactions() {
  const { call } = useApi();
  const [type, setType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const latest = useRef(0);
  const badDates = Boolean(from && to && from > to);

  const load = useCallback(
    async (after: string | null) => {
      const mine = ++latest.current;
      const q = new URLSearchParams({ limit: '50', ...(type && { type }), ...(from && { from }), ...(to && { to }), ...(query && { q: query }), ...(after && { cursor: after }) });
      const r = await call<{ items: Row[]; nextCursor: string | null; totals: Totals }>(`/admin/transactions?${q}`);
      if (mine !== latest.current) return; // a newer filter is already loading
      if (!r.ok) return setError(r.message);
      setError('');
      setRows((old) => [...(after ? (old ?? []) : []), ...r.data.items]);
      setTotals(r.data.totals);
      setCursor(r.data.nextCursor);
    },
    [call, type, from, to, query],
  );
  useEffect(() => {
    if (badDates) return;
    setRows(null);
    void load(null);
  }, [load, badDates]);

  const period = (f: string, t: string) => {
    setFrom(f);
    setTo(t);
  };
  const filtered = Boolean(from || to || query);

  return (
    <>
      <PageHead title="Transactions">
        <p className="mut small">Every payment and refund through Razorpay, newest first. Refunds are made on the order&apos;s page.</p>
      </PageHead>
      <section aria-label="Totals" className="stat-row">
        <Stat label="Received" value={totals ? rupees(totals.receivedPaise) : '…'} hint={totals ? `${totals.received} payment${totals.received === 1 ? '' : 's'}` : undefined} />
        <Stat label="Refunded" value={totals ? rupees(totals.refundedPaise) : '…'} hint={totals ? `${totals.refunds} refund${totals.refunds === 1 ? '' : 's'}` : undefined} />
        <Stat label="Net" value={totals ? rupees(totals.netPaise) : '…'} hint={filtered ? 'For these dates and search' : 'All time'} />
      </section>
      <FilterTabs label="Kind of transaction" value={type} onChange={setType} options={TABS} />
      {error ? <ErrorNote text={error} /> : null}
      <div className="card list-card">
        <div className="list-tools">
          <TableSearch
            id="txn-search"
            label="Search transactions"
            placeholder="Case no., pay_…, invoice, mobile"
            value={typed}
            onChange={(v) => {
              setTyped(v);
              if (!v) setQuery('');
            }}
            onSubmit={(v) => setQuery(v.trim())}
          />
          <div className="field filter-select">
            <label htmlFor="txn-from">From</label>
            <input id="txn-from" type="date" value={from} max={to || day()} onChange={(e) => setFrom(e.target.value)} aria-invalid={badDates} />
          </div>
          <div className="field filter-select">
            <label htmlFor="txn-to">To</label>
            <input id="txn-to" type="date" value={to} min={from || undefined} max={day()} onChange={(e) => setTo(e.target.value)} aria-invalid={badDates} aria-describedby={badDates ? 'txn-date-err' : undefined} />
          </div>
          <div className="row">
            <button type="button" className="btn light sm" onClick={() => period(day(), day())}>
              Today
            </button>
            <button type="button" className="btn light sm" onClick={() => period(`${day().slice(0, 8)}01`, day())}>
              This month
            </button>
            <ActionButton
              label="Download CSV"
              className="btn sm"
              disabled={badDates || !rows?.length}
              run={async () => {
                // the same tab, dates and search as on the screen, every page of it
                const q = new URLSearchParams({ ...(type && { type }), ...(from && { from }), ...(to && { to }), ...(query && { q: query }) });
                const name = ['transactions', type, from || (to && 'start'), to].filter(Boolean).join('-');
                const ok = await downloadFile(`/admin/transactions/export?${q}`, `${name}.csv`);
                return { ok, message: ok ? undefined : 'Could not create the file. Choose shorter dates and try again.' };
              }}
            />
            {from || to ? (
              <button type="button" className="btn ghost sm" onClick={() => period('', '')}>
                All dates
              </button>
            ) : null}
          </div>
          {badDates ? (
            <p className="field-error" id="txn-date-err" role="alert">
              The end date is before the start date.
            </p>
          ) : null}
        </div>
        {!rows ? (
          <Loading />
        ) : (
          <>
            <TableScroll minWidth={900}>
              <table className="stack fixed">
                <Cols widths={[190, 90, 120, 120, 130, 110, null]} />
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Case</th>
                    <th scope="col">Type</th>
                    <th scope="col">Amount</th>
                    <th scope="col">Status</th>
                    <th scope="col">Method</th>
                    <th scope="col">Reference</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.type}-${r.id}`}>
                      <td data-l="Date">{when(r.at)}</td>
                      <td data-l="Case">
                        <Link href={`/order/?id=${r.orderId}`}>
                          <b>{r.caseNo}</b>
                        </Link>
                      </td>
                      <td data-l="Type">{KIND[r.kind] ?? r.kind}</td>
                      <td data-l="Amount">
                        <b>
                          {r.type === 'REFUND' ? '−' : ''}
                          {rupees(r.amountPaise)}
                        </b>
                      </td>
                      <td data-l="Status">
                        <Pill v={r.status === 'CREATED' ? 'NOT_COMPLETED' : r.status} />
                        {r.refundDue ? <span className="pill bad">refund it</span> : null}
                        {r.failureCode ? <span className="small mut"> {r.failureCode.replace(/_/g, ' ').toLowerCase()}</span> : null}
                      </td>
                      <td data-l="Method">{r.method ? (METHOD[r.method] ?? r.method) : '–'}</td>
                      <td data-l="Reference">
                        <span className="mono small" style={{ overflowWrap: 'anywhere' }}>
                          {r.reference ?? '–'}
                        </span>
                        {r.invoiceNo ? <span className="small mut"> {r.invoiceNo}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
            {!rows.length ? <p className="empty">{query ? 'Nothing matches this search. Use the full ID, invoice, case number, mobile or email.' : from || to ? 'No transactions on these dates.' : 'No transactions yet.'}</p> : null}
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
