'use client';

import { useState } from 'react';
import { ActionButton, ErrorNote, Loading, rupees, Section } from '@/components/ui';
import { API_BASE, useLoad } from '@/lib/api';

interface Tax { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number }
interface Report {
  period: { from: string; to: string };
  seller: { gstin: string | null; stateCode: string | null };
  b2cs: (Tax & { placeOfSupply: string; ratePct: number })[];
  b2cl: { invoiceNo: string; issuedAt: string; invoiceValuePaise: number; placeOfSupply: string; ratePct: number; taxablePaise: number }[];
  cdnur: { noteNo: string; issuedAt: string; noteValuePaise: number; placeOfSupply: string; againstInvoiceNo: string; taxablePaise: number }[];
  hsn: (Tax & { sac: string; ratePct: number; totalValuePaise: number })[];
  docs: { nature: string; from: string; to: string; total: number; cancelled: number }[];
  summary: { invoices: number; creditNotes: number; invoiced: Tax & { totalPaise: number }; credited: Tax & { totalPaise: number }; net: Tax };
}

const SECTIONS = [
  ['b2cs', 'B2CS (Table 7)'],
  ['b2cl', 'B2CL (Table 5)'],
  ['cdnur', 'CDNUR (Table 9B)'],
  ['hsn', 'HSN/SAC summary (Table 12)'],
  ['docs', 'Documents issued (Table 13)'],
] as const;

/** Last month in India time ("YYYY-MM"): the usual month to file for. */
function lastMonth(): string {
  const ist = new Date(Date.now() + 5.5 * 3_600_000);
  const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function TaxCells({ t }: { t: Tax }) {
  return (
    <>
      <td>{rupees(t.taxablePaise)}</td>
      <td>{rupees(t.cgstPaise)}</td>
      <td>{rupees(t.sgstPaise)}</td>
      <td>{rupees(t.igstPaise)}</td>
    </>
  );
}

export default function GstReport() {
  const [range, setRange] = useState({ from: lastMonth(), to: lastMonth() });
  const [shown, setShown] = useState(range);
  const q = `from=${shown.from}&to=${shown.to}`;
  const rep = useLoad<Report>(`/admin/reports/gstr1?${q}`);
  const r = rep.data;

  return (
    <>
      <h1>GST report (GSTR-1)</h1>
      <p className="mut small">
        Figures from our GST invoices and credit notes, for whole months in India time. Buyers have no GSTIN, so there is no B2B section. Pure-agent
        reimbursements (government fees paid on the customer&apos;s behalf) are left out. Download the CSV files and give them to the CA to import into the GST
        Offline Tool; the CA checks them before filing.
      </p>

      <Section title="Period">
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            setShown(range);
          }}
        >
          <div>
            <label htmlFor="g-f">From month</label>
            <input id="g-f" type="month" value={range.from} onChange={(e) => setRange({ from: e.target.value, to: range.to < e.target.value ? e.target.value : range.to })} required />
          </div>
          <div>
            <label htmlFor="g-t">To month</label>
            <input id="g-t" type="month" min={range.from} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} required />
          </div>
          <button type="submit" className="btn sm">
            Show
          </button>
        </form>
        <p className="small mut">One month for a monthly return, or up to three months for a quarterly one.</p>
      </Section>

      {rep.error ? <ErrorNote text={rep.error} /> : null}
      {!r ? (
        rep.error ? null : <Loading />
      ) : (
        <>
          <Section title={`Summary ${r.period.from}${r.period.to !== r.period.from ? ` to ${r.period.to}` : ''}`}>
            <p className="small">
              Seller GSTIN: <b>{r.seller.gstin ?? 'not set'}</b>
            </p>
            <div className="card" style={{ padding: 8 }}>
              <table className="stack">
                <thead>
                  <tr>
                    <th scope="col"></th>
                    <th scope="col">Count</th>
                    <th scope="col">Taxable</th>
                    <th scope="col">CGST</th>
                    <th scope="col">SGST</th>
                    <th scope="col">IGST</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Invoices</th>
                    <td>{r.summary.invoices}</td>
                    <TaxCells t={r.summary.invoiced} />
                  </tr>
                  <tr>
                    <th scope="row">Credit notes</th>
                    <td>{r.summary.creditNotes}</td>
                    <TaxCells t={r.summary.credited} />
                  </tr>
                  <tr>
                    <th scope="row">Net</th>
                    <td></td>
                    <TaxCells t={r.summary.net} />
                  </tr>
                </tbody>
              </table>
            </div>
          </Section>

          <Section title="Download for the CA">
            <div className="acts" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {SECTIONS.map(([key, label]) => (
                <ActionButton
                  key={key}
                  label={`${label} CSV`}
                  run={async () => {
                    // fetched with the login cookie; every export is recorded in the audit log
                    const res = await fetch(`${API_BASE}/api/admin/reports/gstr1/${key}?${q}`, { credentials: 'include', cache: 'no-store' });
                    if (!res.ok) return { ok: false, message: 'Could not download the file.' };
                    const a = document.createElement('a');
                    a.href = URL.createObjectURL(await res.blob());
                    // same name the API gives (its header is not readable across origins)
                    a.download = `GSTR1-${shown.from}${shown.to === shown.from ? '' : `-to-${shown.to}`}-${key}.csv`;
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
                    return { ok: true };
                  }}
                />
              ))}
            </div>
          </Section>

          <Section title="B2CS: by place of supply (net of credit notes)">
            {r.b2cs.length === 0 ? (
              <p className="mut">Nothing in this period.</p>
            ) : (
              <div className="card" style={{ padding: 8 }}>
                <table className="stack">
                  <thead>
                    <tr>
                      <th scope="col">Place of supply</th>
                      <th scope="col">Rate</th>
                      <th scope="col">Taxable</th>
                      <th scope="col">CGST</th>
                      <th scope="col">SGST</th>
                      <th scope="col">IGST</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.b2cs.map((x) => (
                      <tr key={`${x.placeOfSupply}-${x.ratePct}`}>
                        <td>{x.placeOfSupply}</td>
                        <td>{x.ratePct}%</td>
                        <TaxCells t={x} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          {r.b2cl.length || r.cdnur.length ? (
            <Section title="B2CL and CDNUR (inter-state, above ₹1 lakh)">
              <ul>
                {r.b2cl.map((x) => (
                  <li key={x.invoiceNo}>
                    Invoice {x.invoiceNo} · {rupees(x.invoiceValuePaise)} · state {x.placeOfSupply}
                  </li>
                ))}
                {r.cdnur.map((x) => (
                  <li key={x.noteNo}>
                    Credit note {x.noteNo} against {x.againstInvoiceNo} · {rupees(x.noteValuePaise)}
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          <Section title="HSN / SAC summary and documents issued">
            <div className="card" style={{ padding: 8 }}>
              <table className="stack">
                <thead>
                  <tr>
                    <th scope="col">SAC</th>
                    <th scope="col">Rate</th>
                    <th scope="col">Total value</th>
                    <th scope="col">Taxable</th>
                    <th scope="col">CGST</th>
                    <th scope="col">SGST</th>
                    <th scope="col">IGST</th>
                  </tr>
                </thead>
                <tbody>
                  {r.hsn.map((x) => (
                    <tr key={`${x.sac}-${x.ratePct}`}>
                      <td>{x.sac}</td>
                      <td>{x.ratePct}%</td>
                      <td>{rupees(x.totalValuePaise)}</td>
                      <TaxCells t={x} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul>
              {r.docs.map((d) => (
                <li key={`${d.nature}-${d.from}`}>
                  {d.nature}: {d.from} to {d.to} · {d.total} issued · {d.cancelled} cancelled
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}
    </>
  );
}
