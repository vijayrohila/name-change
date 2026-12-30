'use client';

import { useState } from 'react';
import { z } from 'zod';
import { day, ErrorNote, FilterSelect, Flash, Loading, PageHead, Pill, rupees, SubmitButton, TableSearch, TextField, useForm, useTableSearch, Cols, TableScroll } from '@/components/ui';
import { useApi, useLoad } from '@/lib/api';

interface Payout { id: string; periodStart: string; periodEnd: string; amountPaise: number; status: string; referenceNo: string | null; paidAt: string | null; tasks: number; lawyer?: { id: string; name: string | null } }
export default function Payouts() {
  const [status, setStatus] = useState('');
  const list = useLoad<{ items: Payout[] }>(`/admin/payouts?limit=50${status ? `&status=${status}` : ''}`);
  const search = useTableSearch(list.data?.items, (p) => [p.lawyer?.name, p.status === 'PAID' ? 'paid' : 'to pay', p.referenceNo, day(p.periodStart), day(p.periodEnd), rupees(p.amountPaise)]);

  return (
    <>
      <PageHead title="Payouts" action={{ href: '/payouts/new/', label: 'New payout' }} />
      <Flash />
      {list.error ? <ErrorNote text={list.error} /> : null}
      {!list.data ? (
        <Loading />
      ) : (
        <div className="card list-card">
          <div className="list-tools">
            <TableSearch id="payout-search" label="Search payouts" placeholder="Lawyer, bank reference or month" value={search.query} onChange={search.setQuery} shown={search.shown.length} total={search.total} note={list.data.items.length >= 50 ? 'latest 50' : undefined} />
            <FilterSelect id="ps" label="Status" value={status} onChange={setStatus} options={[['', 'All'], ['PENDING', 'To pay'], ['PAID', 'Paid']]} />
          </div>
          <TableScroll minWidth={900}>
            <table className="stack fixed">
              <Cols widths={[null, 200, 70, 110, 100, 260]} />
              <thead>
                <tr>
                  <th scope="col">Lawyer</th>
                  <th scope="col">Period</th>
                  <th scope="col">Tasks</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Status</th>
                  <th scope="col">Bank reference</th>
                </tr>
              </thead>
              <tbody>
                {search.shown.map((p) => (
                  <tr key={p.id}>
                    <td data-l="Lawyer">{p.lawyer?.name}</td>
                    <td data-l="Period">
                      {day(p.periodStart)} – {day(p.periodEnd)}
                    </td>
                    <td data-l="Tasks">{p.tasks}</td>
                    <td data-l="Amount">{rupees(p.amountPaise)}</td>
                    <td data-l="Status">
                      <Pill v={p.status} />
                    </td>
                    <td data-l="Bank reference">
                      {p.status === 'PAID' ? (
                        <span className="mono">
                          {p.referenceNo} · {day(p.paidAt)}
                        </span>
                      ) : (
                        <MarkPaid id={p.id} done={list.reload} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
          {!search.shown.length ? <p className="empty">{search.searching ? `No payout matches “${search.query.trim()}”.` : 'No payouts.'}</p> : null}
        </div>
      )}
    </>
  );
}

const utrSchema = z.object({ referenceNo: z.string().trim().regex(/^[A-Za-z0-9-]{4,40}$/, 'The bank reference: 4 to 40 letters, digits or dashes') });

/** One unpaid payout: the bank reference (UTR) of the transfer marks it paid. */
function MarkPaid({ id, done }: { id: string; done: () => Promise<void> }) {
  const { call } = useApi();
  const f = useForm(utrSchema, { referenceNo: '' });
  const save = f.submit(async (v) => {
    const r = await call(`/admin/payouts/${id}/paid`, { method: 'POST', body: { referenceNo: v.referenceNo.trim() } });
    if (!r.ok) return f.setError('referenceNo', r.message);
    await done();
  });
  return (
    <form onSubmit={save} noValidate className="inline-form row-form">
      <TextField form={f} name="referenceNo" label="Bank reference (UTR)" hideLabel placeholder="UTR" maxLength={40} />
      <SubmitButton busy={f.busy} className="btn sm">
        Mark paid
      </SubmitButton>
    </form>
  );
}
