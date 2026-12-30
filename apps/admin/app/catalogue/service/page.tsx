'use client';

import { GST_BPS_ALLOWED } from '@naamsaathi/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { z } from 'zod';
import { CheckField, ErrorNote, PageHead, FormError, Loading, Pill, rupees, rupeesToPaise, rupeeText, Section, SelectField, SubmitButton, TextAreaField, TextField, useConfirm, useForm, when } from '@/components/ui';
import { useApi, useLoad } from '@/lib/api';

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

const fromPaise = (p: number) => (p / 100).toFixed(2);

/** Only the fields that changed, so the audit log shows exactly what was edited. */
function diff<T extends Record<string, unknown>>(before: T, after: T): Partial<T> {
  return Object.fromEntries(Object.entries(after).filter(([k, v]) => JSON.stringify(before[k]) !== JSON.stringify(v))) as Partial<T>;
}

const GST_OPTIONS = GST_BPS_ALLOWED.map((b) => [String(b), `${b / 100}%`] as const);
const text = (min: number, max: number) => z.string().trim().min(min, `At least ${min} characters`).max(max, `At most ${max} characters`);
const price = rupeeText({ min: 100, max: 10_00_000_00 });
const position = (max: number) => z.number({ error: 'Enter a number' }).int('A whole number').min(0, 'At least 0').max(max, `At most ${max}`);

const serviceForm = (hasPlans: boolean) =>
  z.object({
    nameEn: text(2, 80),
    nameHi: text(2, 80),
    descriptionEn: text(2, 300),
    descriptionHi: text(2, 300),
    basePrice: hasPlans ? z.string() : price,
    gstBps: z.number(),
    sortOrder: position(999),
    isActive: z.boolean(),
  });

const planForm = z.object({
  nameEn: text(2, 40),
  nameHi: text(2, 40),
  price,
  timelineEn: text(2, 120),
  timelineHi: text(2, 120),
  isActive: z.boolean(),
});

export default function EditServicePage() {
  return (
    <Suspense fallback={<Loading />}>
      <EditService />
    </Suspense>
  );
}

function EditService() {
  const id = useSearchParams()?.get('id') ?? '';
  const list = useLoad<Service[]>('/admin/catalogue');
  const [notice, setNotice] = useState('');
  // the editors are rebuilt with the saved values, so the confirmation lives up here
  const saved = async (what: string) => {
    setNotice(`${what}: saved. New orders use it from now on.`);
    await list.reload();
  };
  const back = { href: '/catalogue/', label: 'Catalogue' };
  if (list.error) return <ErrorNote text={list.error} />;
  if (!list.data) return <Loading />;
  const s = list.data.find((x) => x.id === id);
  if (!s) return <ErrorNote text="This service was not found." />;
  return (
    <div className="form-page">
      <PageHead title={s.nameEn} back={back}>
        <p className="small mut">New prices show on the website within a minute and apply to new orders; an order keeps the price it was placed at. Every change is recorded in the audit log.</p>
      </PageHead>
      {notice ? (
        <p className="alert ok" role="status">
          {notice}
        </p>
      ) : null}
      <ServiceEditor key={`${s.id}-${s.updatedAt}`} s={s} saved={saved} onNothing={() => setNotice('Nothing changed.')} />
    </div>
  );
}

function ServiceEditor({ s, saved, onNothing }: { s: Service; saved: (what: string) => Promise<void>; onNothing: () => void }) {
  const { call } = useApi();
  const hasPlans = s.plans.length > 0;
  const schema = useMemo(() => serviceForm(hasPlans), [hasPlans]);
  const start = { nameEn: s.nameEn, nameHi: s.nameHi, descriptionEn: s.descriptionEn, descriptionHi: s.descriptionHi, basePrice: fromPaise(s.basePricePaise), gstBps: s.gstBps, sortOrder: s.sortOrder, isActive: s.isActive };
  const f = useForm(schema, start);
  const confirm = useConfirm();

  const save = f.submit(async (v) => {
    const { basePrice, ...rest } = v;
    const { basePrice: _b, ...was } = start;
    const body: Record<string, unknown> = diff(was, { ...rest, nameEn: rest.nameEn.trim(), nameHi: rest.nameHi.trim(), descriptionEn: rest.descriptionEn.trim(), descriptionHi: rest.descriptionHi.trim() });
    const paise = rupeesToPaise(basePrice);
    if (!hasPlans && paise !== s.basePricePaise) body['basePricePaise'] = paise;
    if (!Object.keys(body).length) return onNothing();
    const question =
      v.isActive !== s.isActive
        ? v.isActive
          ? { title: `Switch ${s.nameEn} on?`, text: 'Customers can order it again on the website.', confirmLabel: 'Yes, switch on', tone: 'question' as const }
          : { title: `Switch ${s.nameEn} off?`, text: 'Customers can no longer order it. Orders already placed carry on.', confirmLabel: 'Yes, switch off', tone: 'danger' as const }
        : body['basePricePaise'] !== undefined
          ? { title: 'Change the price?', text: `${rupees(s.basePricePaise)} → ${rupees(paise)} + GST, for new orders. Orders already placed keep their price.`, confirmLabel: 'Yes, change it' }
          : null;
    if (question && !(await confirm(question))) return;
    const r = await call(`/admin/catalogue/services/${s.id}`, { method: 'PATCH', body });
    if (!r.ok) return f.setError('_form', r.message);
    await saved(s.nameEn);
  });

  return (
    <Section title="Service">
      <p className="small">
        <Pill v={s.isActive ? 'ACTIVE' : 'INACTIVE'} /> <span className="mut">{s.group === 'NAME_CHANGE' ? 'Name change' : 'Legal documents'} · last changed {when(s.updatedAt)}</span>
      </p>
      <form onSubmit={save} noValidate>
        <div className="form-grid">
          <TextField form={f} name="nameEn" label="Name (English)" maxLength={80} />
          <TextField form={f} name="nameHi" label="Name (Hindi)" lang="hi" maxLength={80} />
          <TextAreaField form={f} name="descriptionEn" label="Description (English)" rows={3} maxLength={300} />
          <TextAreaField form={f} name="descriptionHi" label="Description (Hindi)" lang="hi" rows={3} maxLength={300} />
          {!hasPlans ? <TextField form={f} name="basePrice" label="Price before GST (₹)" inputMode="decimal" hint={`Now ${rupees(s.basePricePaise)}`} /> : null}
          <SelectField form={f} name="gstBps" label="GST rate" options={GST_OPTIONS} asNumber />
          <TextField form={f} name="sortOrder" label="Position in lists" type="number" min={0} max={999} hint="Smaller numbers come first." />
        </div>
        <CheckField form={f} name="isActive" label="On the website" />
        <FormError form={f} />
        <div className="form-actions">
          <SubmitButton busy={f.busy} className="btn sm">
            Save service
          </SubmitButton>
        </div>
      </form>

      {hasPlans ? (
        <div className="plan-list">
          <h3 className="form-sub">Plans</h3>
          {s.plans.map((p) => (
            <PlanEditor key={p.code} s={s} p={p} saved={saved} onNothing={onNothing} />
          ))}
        </div>
      ) : null}
    </Section>
  );
}

function PlanEditor({ s, p, saved, onNothing }: { s: Service; p: Plan; saved: (what: string) => Promise<void>; onNothing: () => void }) {
  const { call } = useApi();
  const start = { nameEn: p.nameEn, nameHi: p.nameHi, price: fromPaise(p.pricePaise), timelineEn: p.timeline?.en ?? '', timelineHi: p.timeline?.hi ?? '', isActive: p.isActive };
  const f = useForm(planForm, start);
  const confirm = useConfirm();

  const save = f.submit(async (v) => {
    const { price: typed, ...rest } = v;
    const { price: _s, ...was } = start;
    const body: Record<string, unknown> = diff(was, { ...rest, nameEn: rest.nameEn.trim(), nameHi: rest.nameHi.trim(), timelineEn: rest.timelineEn.trim(), timelineHi: rest.timelineHi.trim() });
    const paise = rupeesToPaise(typed);
    if (paise !== p.pricePaise) body['pricePaise'] = paise;
    if (!Object.keys(body).length) return onNothing();
    const question =
      paise !== p.pricePaise
        ? { title: `Change the ${p.nameEn} price?`, text: `${rupees(p.pricePaise)} → ${rupees(paise)} + GST, for new orders. Orders already placed keep their price.`, confirmLabel: 'Yes, change it' }
        : v.isActive !== p.isActive && !v.isActive
          ? { title: `Switch the ${p.nameEn} plan off?`, text: 'Customers can no longer choose it.', confirmLabel: 'Yes, switch off', tone: 'danger' as const }
          : null;
    if (question && !(await confirm(question))) return;
    const r = await call(`/admin/catalogue/services/${s.id}/plans/${p.code}`, { method: 'PATCH', body });
    if (!r.ok) return f.setError('_form', r.message);
    await saved(`${s.nameEn}, ${p.nameEn} plan`);
  });

  return (
    <form className="plan-edit" onSubmit={save} noValidate aria-label={`${p.code} plan`}>
      <p className="small">
        <code>{p.code}</code> <span className="mut">· now {rupees(p.pricePaise)} + GST</span> <Pill v={p.isActive ? 'ACTIVE' : 'INACTIVE'} />
      </p>
      <div className="form-grid">
        <TextField form={f} name="nameEn" label="Name (English)" maxLength={40} />
        <TextField form={f} name="nameHi" label="Name (Hindi)" lang="hi" maxLength={40} />
        <TextField form={f} name="price" label="Price before GST (₹)" inputMode="decimal" />
        <TextField form={f} name="timelineEn" label="Timeline (English)" maxLength={120} />
        <TextField form={f} name="timelineHi" label="Timeline (Hindi)" lang="hi" maxLength={120} />
      </div>
      <CheckField form={f} name="isActive" label="Plan is on" />
      <FormError form={f} />
      <div className="form-actions">
        <SubmitButton busy={f.busy} className="btn sm">
          Save plan
        </SubmitButton>
      </div>
    </form>
  );
}
