'use client';

import { useState } from 'react';
import { ActionButton, day, ErrorNote, Loading, Pill, rupees, Section } from '@/components/ui';
import { useApi, useLoad } from '@/lib/api';

interface Payout { id: string; periodStart: string; periodEnd: string; amountPaise: number; status: string; referenceNo: string | null; paidAt: string | null; tasks: number; lawyer?: { id: string; name: string | null } }
const ist = (offsetDays = 0) => new Date(Date.now() + 5.5 * 3_600_000 - offsetDays * 86_400_000).toISOString().slice(0, 10);

export default function Payouts() {
  const { call } = useApi();
  const [status, setStatus] = useState('');
  const list = useLoad<{ items: Payout[] }>(`/admin/payouts?limit=50${status ? `&status=${status}` : ''}`);
  const lawyers = useLoad<{ items: { id: string; name: string | null; city: string }[] }>('/admin/lawyers?limit=50');
  const [form, setForm] = useState({ lawyerId: '', periodStart: ist(15), periodEnd: ist(0) });
  const [utr, setUtr] = useState<Record<string, string>>({});

  return (
    <>
      <h1>Payouts</h1>
      <Section title="New payout">
        <p className="small mut">Collects the lawyer&apos;s approved work in the period that is not paid yet (sample schedule: 1st and 15th).</p>
        <div className="inline-form">
          <div>
            <label htmlFor="p-l">Lawyer</label>
            <select id="p-l" value={form.lawyerId} onChange={(e) => setForm({ ...form, lawyerId: e.target.value })}>
              <option value="">Choose…</option>
              {lawyers.data?.items.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} · {l.city}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="p-s">From</label>
            <input id="p-s" type="date" value={form.periodStart} onChange={(e) => setForm({ ...form, periodStart: e.target.value })} />
          </div>
          <div>
            <label htmlFor="p-e">To</label>
            <input id="p-e" type="date" value={form.periodEnd} onChange={(e) => setForm({ ...form, periodEnd: e.target.value })} />
          </div>
          <ActionButton
            label="Create payout"
            disabled={!form.lawyerId}
            run={async () => {
              const r = await call('/admin/payouts', { method: 'POST', body: form });
              await list.reload();
              return { ok: r.ok, message: r.ok ? undefined : r.message };
            }}
          />
        </div>
      </Section>

      <div className="filters">
        <label htmlFor="ps" className="visually-hidden">
          Status
        </label>
        <select id="ps" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option>
          <option value="PENDING">To pay</option>
          <option value="PAID">Paid</option>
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
                <th scope="col">Lawyer</th>
                <th scope="col">Period</th>
                <th scope="col">Tasks</th>
                <th scope="col">Amount</th>
                <th scope="col">Status</th>
                <th scope="col">Bank reference</th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((p) => (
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
                      <span className="row">
                        <input aria-label="UTR" placeholder="UTR" value={utr[p.id] ?? ''} onChange={(e) => setUtr({ ...utr, [p.id]: e.target.value })} style={{ width: 180 }} />
                        <ActionButton
                          label="Mark paid"
                          disabled={(utr[p.id] ?? '').trim().length < 4}
                          run={async () => {
                            const r = await call(`/admin/payouts/${p.id}/paid`, { method: 'POST', body: { referenceNo: (utr[p.id] ?? '').trim() } });
                            await list.reload();
                            return { ok: r.ok, message: r.ok ? undefined : r.message };
                          }}
                        />
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.data.items.length ? <p className="empty">No payouts.</p> : null}
        </div>
      )}
    </>
  );
}
