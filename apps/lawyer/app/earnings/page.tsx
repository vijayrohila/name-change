'use client';

import { day, ErrorNote, Loading, Pill, rupees, Section } from '@naamsaathi/ui/staff/widgets';
import { TableSearch, useTableSearch, Cols, TableScroll } from '@naamsaathi/ui/staff/form';
import { useLoad } from '@/lib/api';

interface Earnings { approvedNotInPayoutPaise: number; approvedNotInPayoutTasks: number; payoutPendingPaise: number; paidPaise: number }
interface Payout { id: string; periodStart: string; periodEnd: string; amountPaise: number; status: string; referenceNo: string | null; paidAt: string | null; tasks: number }

export default function EarningsPage() {
  const e = useLoad<Earnings>('/lawyer/earnings');
  const p = useLoad<{ items: Payout[] }>('/lawyer/payouts?limit=50');
  const search = useTableSearch(p.data?.items, (x) => [x.status === 'PAID' ? 'paid' : 'to be paid', x.referenceNo, day(x.periodStart), day(x.periodEnd), rupees(x.amountPaise)]);
  return (
    <>
      <h1>Earnings</h1>
      {e.error ? <ErrorNote text={e.error} /> : null}
      {!e.data ? (
        <Loading />
      ) : (
        <div className="stats" style={{ marginBottom: 18 }}>
          <div>
            <span>
              <b>{rupees(e.data.approvedNotInPayoutPaise)}</b>
              Approved, next payout ({e.data.approvedNotInPayoutTasks} cases)
            </span>
          </div>
          <div>
            <span>
              <b>{rupees(e.data.payoutPendingPaise)}</b>
              Being transferred
            </span>
          </div>
          <div>
            <span>
              <b>{rupees(e.data.paidPaise)}</b>
              Paid so far
            </span>
          </div>
        </div>
      )}
      <Section title="Payouts">
        <p className="small mut">Approved work is paid on the 1st and 15th of each month to your bank account (sample schedule).</p>
        {!p.data ? (
          <Loading />
        ) : !p.data.items.length ? (
          <p className="empty">No payouts yet.</p>
        ) : (
          <>
          <div className="list-tools plain">
            <TableSearch id="payout-search" label="Search payouts" placeholder="Month, bank reference or status" value={search.query} onChange={search.setQuery} shown={search.shown.length} total={search.total} note={p.data.items.length >= 50 ? 'latest 50' : undefined} />
          </div>
          <TableScroll minWidth={720}>
            <table className="stack fixed">
              <Cols widths={[null, 90, 130, 120, null]} />
              <thead>
                <tr>
                  <th scope="col">Period</th>
                  <th scope="col">Cases</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Status</th>
                  <th scope="col">Bank reference</th>
                </tr>
              </thead>
              <tbody>
                {search.shown.map((x) => (
                  <tr key={x.id}>
                    <td data-l="Period">
                      {day(x.periodStart)} – {day(x.periodEnd)}
                    </td>
                    <td data-l="Cases">{x.tasks}</td>
                    <td data-l="Amount">{rupees(x.amountPaise)}</td>
                    <td data-l="Status">
                      <Pill v={x.status} />
                    </td>
                    <td data-l="Bank reference" className="mono">
                      {x.referenceNo ? `${x.referenceNo} · ${day(x.paidAt)}` : '–'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
          {search.searching && !search.shown.length ? <p className="empty">No payout matches “{search.query.trim()}”.</p> : null}
          </>
        )}
      </Section>
    </>
  );
}
