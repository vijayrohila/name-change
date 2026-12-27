'use client';

import { GST_BPS_ALLOWED } from '@naamsaathi/shared';
import { useState } from 'react';
import { ActionButton, ErrorNote, Loading, Pill, rupees, Section, when } from '@/components/ui';
import { useApi, useLoad, type Call } from '@/lib/api';

interface Plan { code: string; nameEn: string; nameHi: string; pricePaise: number; timeline: { en?: string; hi?: string } | null; isActive: boolean; sortOrder: number }
interface Service {
  id: string;
  group: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string;
  descriptionHi: string;
  basePricePaise: number;
  gstBps: number;
  isActive: boolean;
  sortOrder: number;
  updatedAt: string;
  plans: Plan[];
}

/** "3,999.00" → 399900 paise; anything that is not a sensible amount → NaN. */
const toPaise = (v: string) => (/^\d{1,7}(\.\d{1,2})?$/.test(v.replace(/,/g, '').trim()) ? Math.round(Number(v.replace(/,/g, '')) * 100) : NaN);
const fromPaise = (p: number) => (p / 100).toFixed(2);

/** Only the fields that changed, so the audit log shows exactly what was edited. */
function diff<T extends Record<string, unknown>>(before: T, after: T): Partial<T> {
  return Object.fromEntries(Object.entries(after).filter(([k, v]) => JSON.stringify(before[k]) !== JSON.stringify(v))) as Partial<T>;
}

const result = (r: Awaited<ReturnType<Call>>) => ({ ok: r.ok, message: r.ok ? ((r.data as { changed?: boolean })?.changed === false ? 'Nothing changed.' : 'Saved.') : r.message });

export default function Catalogue() {
  const list = useLoad<Service[]>('/admin/catalogue');
  const [notice, setNotice] = useState('');
  // the editors are rebuilt with the saved values, so the confirmation lives up here
  const saved = async (what: string) => {
    setNotice(`${what}: saved. New orders use it from now on.`);
    await list.reload();
  };
  return (
    <>
      <h1>Catalogue</h1>
      <p className="mut small">
        Names, prices, GST rate and which services and plans are on. New prices show on the website within a minute and apply to new orders; an order keeps the
        price it was placed at. The steps, form and document checklist of each service come from the code. Every change is recorded in the audit log.
      </p>
      {notice ? (
        <p className="alert" role="status">
          {notice}
        </p>
      ) : null}
      {list.error ? <ErrorNote text={list.error} /> : null}
      {!list.data ? <Loading /> : list.data.map((s) => <ServiceEditor key={`${s.id}-${s.updatedAt}`} s={s} saved={saved} />)}
    </>
  );
}

function ServiceEditor({ s, saved }: { s: Service; saved: (what: string) => Promise<void> }) {
  const { call } = useApi();
  const start = { nameEn: s.nameEn, nameHi: s.nameHi, descriptionEn: s.descriptionEn, descriptionHi: s.descriptionHi, basePrice: fromPaise(s.basePricePaise), gstBps: s.gstBps, isActive: s.isActive, sortOrder: s.sortOrder };
  const [f, setF] = useState(start);
  const price = toPaise(f.basePrice);
  const hasPlans = s.plans.length > 0;

  return (
    <Section title={`${s.nameEn} (${s.id})`}>
      <p className="small">
        <Pill v={s.isActive ? 'ACTIVE' : 'INACTIVE'} /> <span className="mut">{s.group === 'NAME_CHANGE' ? 'Name change' : 'Legal documents'} · last changed {when(s.updatedAt)}</span>
      </p>
      <div className="grid2">
        <div>
          <label className="f" htmlFor={`${s.id}-ne`}>Name (English)</label>
          <input id={`${s.id}-ne`} value={f.nameEn} maxLength={80} onChange={(e) => setF({ ...f, nameEn: e.target.value })} />
        </div>
        <div>
          <label className="f" htmlFor={`${s.id}-nh`}>Name (Hindi)</label>
          <input id={`${s.id}-nh`} lang="hi" value={f.nameHi} maxLength={80} onChange={(e) => setF({ ...f, nameHi: e.target.value })} />
        </div>
        <div>
          <label className="f" htmlFor={`${s.id}-de`}>Description (English)</label>
          <textarea id={`${s.id}-de`} rows={2} value={f.descriptionEn} maxLength={300} onChange={(e) => setF({ ...f, descriptionEn: e.target.value })} />
        </div>
        <div>
          <label className="f" htmlFor={`${s.id}-dh`}>Description (Hindi)</label>
          <textarea id={`${s.id}-dh`} lang="hi" rows={2} value={f.descriptionHi} maxLength={300} onChange={(e) => setF({ ...f, descriptionHi: e.target.value })} />
        </div>
      </div>
      <div className="inline-form">
        {!hasPlans ? (
          <div>
            <label htmlFor={`${s.id}-bp`}>Price before GST (₹)</label>
            <input id={`${s.id}-bp`} inputMode="decimal" value={f.basePrice} onChange={(e) => setF({ ...f, basePrice: e.target.value })} aria-invalid={Number.isNaN(price)} />
          </div>
        ) : null}
        <div>
          <label htmlFor={`${s.id}-gst`}>GST rate</label>
          <select id={`${s.id}-gst`} value={f.gstBps} onChange={(e) => setF({ ...f, gstBps: Number(e.target.value) })}>
            {GST_BPS_ALLOWED.map((b) => (
              <option key={b} value={b}>
                {b / 100}%
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${s.id}-so`}>Position</label>
          <input id={`${s.id}-so`} type="number" min={0} max={999} value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: Number(e.target.value) })} style={{ width: 90 }} />
        </div>
        <label className="chk">
          <input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />
          <span>On the website</span>
        </label>
        <ActionButton
          label="Save service"
          disabled={!hasPlans && Number.isNaN(price)}
          confirm={f.isActive !== s.isActive ? (f.isActive ? 'Switch this service on?' : 'Switch this service off? Customers can no longer order it.') : undefined}
          run={async () => {
            const { basePrice, ...rest } = f;
            const { basePrice: _b, ...was } = start;
            const body: Record<string, unknown> = diff(was, rest);
            if (!hasPlans && price !== s.basePricePaise) body['basePricePaise'] = price;
            if (!Object.keys(body).length) return { ok: true, message: 'Nothing changed.' };
            const r = await call(`/admin/catalogue/services/${s.id}`, { method: 'PATCH', body });
            if (r.ok) await saved(s.nameEn);
            return result(r);
          }}
        />
      </div>

      {hasPlans ? (
        <div className="card" style={{ padding: 8, marginTop: 12 }}>
          <table className="stack">
            <thead>
              <tr>
                <th scope="col">Plan</th>
                <th scope="col">Name (English / Hindi)</th>
                <th scope="col">Price before GST (₹)</th>
                <th scope="col">Timeline (English / Hindi)</th>
                <th scope="col">On</th>
                <th scope="col"></th>
              </tr>
            </thead>
            <tbody>
              {s.plans.map((p) => (
                <PlanRow key={p.code} s={s} p={p} saved={saved} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Section>
  );
}

function PlanRow({ s, p, saved }: { s: Service; p: Plan; saved: (what: string) => Promise<void> }) {
  const { call } = useApi();
  const start = { nameEn: p.nameEn, nameHi: p.nameHi, price: fromPaise(p.pricePaise), timelineEn: p.timeline?.en ?? '', timelineHi: p.timeline?.hi ?? '', isActive: p.isActive };
  const [f, setF] = useState(start);
  const price = toPaise(f.price);
  const id = `${s.id}-${p.code}`;
  return (
    <tr>
      <td>
        <code>{p.code}</code>
        <div className="small mut">now {rupees(p.pricePaise)} + GST</div>
      </td>
      <td>
        <label className="visually-hidden" htmlFor={`${id}-ne`}>English name of {p.code}</label>
        <input id={`${id}-ne`} value={f.nameEn} maxLength={40} onChange={(e) => setF({ ...f, nameEn: e.target.value })} />
        <label className="visually-hidden" htmlFor={`${id}-nh`}>Hindi name of {p.code}</label>
        <input id={`${id}-nh`} lang="hi" value={f.nameHi} maxLength={40} onChange={(e) => setF({ ...f, nameHi: e.target.value })} />
      </td>
      <td>
        <label className="visually-hidden" htmlFor={`${id}-pr`}>Price of {p.code} in rupees</label>
        <input id={`${id}-pr`} inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} aria-invalid={Number.isNaN(price)} style={{ width: 120 }} />
      </td>
      <td>
        <label className="visually-hidden" htmlFor={`${id}-te`}>English timeline of {p.code}</label>
        <input id={`${id}-te`} value={f.timelineEn} maxLength={120} onChange={(e) => setF({ ...f, timelineEn: e.target.value })} />
        <label className="visually-hidden" htmlFor={`${id}-th`}>Hindi timeline of {p.code}</label>
        <input id={`${id}-th`} lang="hi" value={f.timelineHi} maxLength={120} onChange={(e) => setF({ ...f, timelineHi: e.target.value })} />
      </td>
      <td>
        <label className="chk">
          <input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />
          <span className="visually-hidden">{p.code} is on</span>
        </label>
      </td>
      <td>
        <ActionButton
          label="Save plan"
          disabled={Number.isNaN(price)}
          confirm={price !== p.pricePaise ? `Change the ${p.code} price from ${rupees(p.pricePaise)} to ${rupees(price)} (before GST) for new orders?` : undefined}
          run={async () => {
            const { price: _p, ...rest } = f;
            const { price: _s, ...was } = start;
            const body: Record<string, unknown> = diff(was, rest);
            if (price !== p.pricePaise) body['pricePaise'] = price;
            if (!Object.keys(body).length) return { ok: true, message: 'Nothing changed.' };
            const r = await call(`/admin/catalogue/services/${s.id}/plans/${p.code}`, { method: 'PATCH', body });
            if (r.ok) await saved(`${s.nameEn}, ${p.nameEn} plan`);
            return result(r);
          }}
        />
      </td>
    </tr>
  );
}
