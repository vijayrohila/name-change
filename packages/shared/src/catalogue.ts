import { z } from 'zod';
import { gazetteNameSchema } from './fields.js';

/**
 * Service catalogue: each service is configuration (stored as JSON in the `services` table),
 * so a new service needs no code change. These schemas check that configuration, and the
 * helpers below are used by both the API and the web wizard, so the price shown before payment
 * is exactly the price the API charges.
 */

const FIELD_KEY_RX = /^[a-z][a-zA-Z0-9]{0,31}$/;
const ITEM_KEY_RX = /^[a-z][a-z0-9_]{0,39}$/;
const STAGE_KEY_RX = /^[A-Z][A-Z0-9_]{0,39}$/;

export const SERVICE_ID_RX = /^[a-z][a-z0-9-]{1,39}$/;
export const fieldKeySchema = z.string().regex(FIELD_KEY_RX);
export const itemKeySchema = z.string().regex(ITEM_KEY_RX);

export const biTextSchema = z.strictObject({
  en: z.string().trim().min(1).max(300),
  hi: z.string().trim().min(1).max(300),
});
export type BiText = z.infer<typeof biTextSchema>;

// ───────────── Form fields ─────────────

export const FIELD_TYPES = ['name', 'text', 'textarea', 'number', 'select', 'multiselect'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const formFieldSchema = z
  .strictObject({
    key: fieldKeySchema,
    label: biTextSchema,
    /** name = Gazette-safe name (English letters and spaces) */
    type: z.enum(FIELD_TYPES),
    options: z
      .array(z.strictObject({ value: z.string().min(1).max(60), label: biTextSchema }))
      .min(1)
      .max(30)
      .optional(),
    optional: z.boolean().default(false),
    /** number: largest value allowed; text / textarea: longest length */
    max: z.number().int().positive().optional(),
    /** e.g. the new name must differ from the old name (case-insensitive) */
    notEqualTo: fieldKeySchema.optional(),
    hint: biTextSchema.optional(),
  })
  .superRefine((f, ctx) => {
    const choice = f.type === 'select' || f.type === 'multiselect';
    if (choice && !f.options) ctx.addIssue({ code: 'custom', path: ['options'], message: 'is required for select fields' });
    if (!choice && f.options) ctx.addIssue({ code: 'custom', path: ['options'], message: 'is only for select fields' });
  });
export type FormField = z.infer<typeof formFieldSchema>;

export const caseTypeSchema = z.strictObject({
  key: itemKeySchema,
  label: biTextSchema,
  hint: biTextSchema.optional(),
  /** minor's case: the parent or guardian must give separate consent (DPDP s.9) */
  guardianConsent: z.boolean().default(false),
});
export type CaseType = z.infer<typeof caseTypeSchema>;

export const formConfigSchema = z.strictObject({
  caseTypes: z.array(caseTypeSchema).min(1).max(20).optional(),
  fields: z.array(formFieldSchema).max(30),
});
export type FormConfig = z.infer<typeof formConfigSchema>;

// ───────────── Tracker stages ─────────────

/**
 * What moves an order past a stage. `payment`, `documents` and `verification` are moved by the
 * system; `approval` by the customer approving a draft; none = the team moves it by hand.
 */
export const STAGE_NEEDS = ['payment', 'documents', 'verification', 'approval'] as const;
export type StageNeeds = (typeof STAGE_NEEDS)[number];

export const draftKindSchema = z.strictObject({ key: itemKeySchema, label: biTextSchema });
export type DraftKind = z.infer<typeof draftKindSchema>;

export const stageSchema = z
  .strictObject({
    key: z.string().regex(STAGE_KEY_RX),
    label: biTextSchema,
    needs: z.enum(STAGE_NEEDS).optional(),
    /** only for these plan codes (e.g. Basic skips "Submitted to Gazette") */
    plans: z.array(itemKeySchema).min(1).optional(),
    /** approval stages: the drafts the customer must approve (affidavit, newspaper ad ...) */
    drafts: z.array(draftKindSchema).min(1).max(5).optional(),
  })
  .refine((s) => (s.needs === 'approval') === Boolean(s.drafts), { message: 'an approval stage needs drafts, and only approval stages have drafts' });
export type Stage = z.infer<typeof stageSchema>;

// ───────────── Document checklist ─────────────

export const documentItemSchema = z.strictObject({
  key: itemKeySchema,
  label: biTextSchema,
  hint: biTextSchema.optional(),
  optional: z.boolean().default(false),
  /** only for these case types; absent = every order of the service */
  caseTypes: z.array(itemKeySchema).min(1).optional(),
});
export type DocumentItem = z.infer<typeof documentItemSchema>;

// ───────────── Pricing ─────────────

export const pricingRulesSchema = z.strictObject({
  /** field whose answer is the quantity: a number, a select with numeric values, or a multiselect (count) */
  unitsField: fieldKeySchema.optional(),
  maxUnits: z.number().int().min(1).max(50).default(10),
  unitLabel: biTextSchema.optional(),
  /** select field whose option values are rupees paid to the government per unit (e.g. stamp value) */
  govtFeeField: fieldKeySchema.optional(),
  /** shown when the government fee is collected later at actuals (e.g. rent stamp duty) */
  govtFeeNote: biTextSchema.optional(),
});
export type PricingRules = z.infer<typeof pricingRulesSchema>;

/** Everything about a service that lives in JSON columns, checked as one unit. */
export const serviceConfigSchema = z
  .strictObject({
    formSchema: formConfigSchema,
    stages: z.array(stageSchema).min(2).max(20),
    documents: z.array(documentItemSchema).max(30),
    pricingRules: pricingRulesSchema.nullable(),
  })
  .superRefine((c, ctx) => {
    const dup = (keys: string[]) => keys.find((k, i) => keys.indexOf(k) !== i);
    const fieldKeys = c.formSchema.fields.map((f) => f.key);
    const caseKeys = c.formSchema.caseTypes?.map((t) => t.key) ?? [];
    const problems: [string, string | undefined][] = [
      ['duplicate field key', dup(fieldKeys)],
      ['duplicate case type', dup(caseKeys)],
      ['duplicate stage key', dup(c.stages.map((s) => s.key))],
      ['duplicate document key', dup(c.documents.map((d) => d.key))],
    ];
    for (const [msg, key] of problems) if (key) ctx.addIssue({ code: 'custom', message: `${msg}: ${key}` });

    if (c.stages[0]?.needs !== 'payment') ctx.addIssue({ code: 'custom', path: ['stages', 0], message: 'the first stage must need payment' });
    for (const d of c.documents) {
      for (const t of d.caseTypes ?? []) {
        if (!caseKeys.includes(t)) ctx.addIssue({ code: 'custom', path: ['documents'], message: `unknown case type ${t}` });
      }
    }
    for (const f of c.formSchema.fields) {
      if (f.notEqualTo && !fieldKeys.includes(f.notEqualTo)) {
        ctx.addIssue({ code: 'custom', path: ['formSchema'], message: `unknown field ${f.notEqualTo}` });
      }
    }
    const p = c.pricingRules;
    if (p?.unitsField && !fieldKeys.includes(p.unitsField)) ctx.addIssue({ code: 'custom', path: ['pricingRules'], message: 'unknown unitsField' });
    if (p?.govtFeeField) {
      const f = c.formSchema.fields.find((x) => x.key === p.govtFeeField);
      if (!f || f.type !== 'select' || f.options!.some((o) => !/^\d{1,7}$/.test(o.value))) {
        ctx.addIssue({ code: 'custom', path: ['pricingRules'], message: 'govtFeeField must be a select with rupee values' });
      }
    }
  });
export type ServiceConfig = z.infer<typeof serviceConfigSchema>;

// ───────────── Helpers used by the API and the wizard ─────────────

export type FormAnswers = Record<string, string | number | string[]>;

/** Builds the strict validator for one service's form (unknown keys are rejected). */
export function buildFormValidator(fields: readonly FormField[]): z.ZodType<FormAnswers> {
  const shape: Record<string, z.ZodType> = {};
  for (const f of fields) {
    let s: z.ZodType;
    switch (f.type) {
      case 'name':
        s = gazetteNameSchema;
        break;
      case 'text':
        s = z.string().trim().min(1).max(f.max ?? 200);
        break;
      case 'textarea':
        s = z.string().trim().min(1).max(f.max ?? 2000);
        break;
      case 'number':
        s = z.number().int().min(0).max(f.max ?? 1_000_000_000);
        break;
      case 'select':
        s = z.enum(f.options!.map((o) => o.value) as [string, ...string[]]);
        break;
      case 'multiselect':
        s = z
          .array(z.enum(f.options!.map((o) => o.value) as [string, ...string[]]))
          .min(1)
          .max(f.options!.length)
          .refine((v) => new Set(v).size === v.length, 'Each choice only once');
        break;
    }
    shape[f.key] = f.optional ? s.optional() : s;
  }
  const pairs = fields.filter((f) => f.notEqualTo).map((f) => [f.key, f.notEqualTo!] as const);
  return z.strictObject(shape).superRefine((v: Record<string, unknown>, ctx) => {
    for (const [a, b] of pairs) {
      const x = v[a];
      const y = v[b];
      if (typeof x === 'string' && typeof y === 'string' && x.toLowerCase() === y.toLowerCase()) {
        ctx.addIssue({ code: 'custom', path: [a], message: 'Must be different' });
      }
    }
  }) as unknown as z.ZodType<FormAnswers>;
}

/** The tracker stages that apply to an order of this plan. */
export function stagesForPlan(stages: readonly Stage[], planCode: string | null): Stage[] {
  return stages.filter((s) => !s.plans || (planCode !== null && s.plans.includes(planCode)));
}

/** Every draft kind an order of this plan goes through (from its approval stages). */
export function draftKindsForPlan(stages: readonly Stage[], planCode: string | null): DraftKind[] {
  return stagesForPlan(stages, planCode).flatMap((s) => s.drafts ?? []);
}

/** The document checklist that applies to an order of this case type. */
export function documentsForCase(documents: readonly DocumentItem[], caseType: string | null): DocumentItem[] {
  return documents.filter((d) => !d.caseTypes || (caseType !== null && d.caseTypes.includes(caseType)));
}

export interface Price {
  unitPricePaise: number;
  units: number;
  /** our fee before GST */
  servicePaise: number;
  gstPaise: number;
  /** paid to the government (no GST); null = none, or collected later at actuals */
  govtFeePaise: number | null;
  totalPaise: number;
}

export class PriceError extends Error {}

/**
 * Integer paise throughout. GST is charged on our fee only, rounded to the nearest paisa.
 * `answers` must already have passed buildFormValidator.
 */
export function computePrice(args: {
  unitPricePaise: number;
  gstBps: number;
  rules: PricingRules | null;
  answers: FormAnswers;
}): Price {
  const { unitPricePaise, gstBps, rules, answers } = args;
  let units = 1;
  if (rules?.unitsField) {
    const v = answers[rules.unitsField];
    units = Array.isArray(v) ? v.length : typeof v === 'number' ? v : Number.parseInt(String(v ?? ''), 10);
    if (!Number.isInteger(units) || units < 1 || units > rules.maxUnits) throw new PriceError('Quantity is out of range');
  }
  const servicePaise = unitPricePaise * units;
  const gstPaise = Math.round((servicePaise * gstBps) / 10_000);
  let govtFeePaise: number | null = null;
  if (rules?.govtFeeField) {
    const rupees = Number.parseInt(String(answers[rules.govtFeeField] ?? ''), 10);
    if (!Number.isInteger(rupees) || rupees < 0) throw new PriceError('Government fee is missing');
    govtFeePaise = rupees * 100 * units;
  }
  return { unitPricePaise, units, servicePaise, gstPaise, govtFeePaise, totalPaise: servicePaise + gstPaise + (govtFeePaise ?? 0) };
}

// ───────────── admin: editing the catalogue ─────────────

/** GST rates a service can carry, in basis points (0, 5, 12, 18, 28, 40 %). */
export const GST_BPS_ALLOWED = [0, 500, 1200, 1800, 2800, 4000] as const;
const pricePaise = z.number().int().min(100, 'At least ₹1').max(10_00_000_00, 'At most ₹10,00,000');
const text = (max: number) => z.string().trim().min(2).max(max);

/** What the admin may change on a service (the workflow itself stays in the code). */
export const updateServiceSchema = z
  .strictObject({
    nameEn: text(80),
    nameHi: text(80),
    descriptionEn: text(300),
    descriptionHi: text(300),
    basePricePaise: pricePaise,
    gstBps: z.number().int().refine((v) => (GST_BPS_ALLOWED as readonly number[]).includes(v), 'Not a GST rate'),
    isActive: z.boolean(),
    sortOrder: z.number().int().min(0).max(999),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export type UpdateService = z.infer<typeof updateServiceSchema>;

/** What the admin may change on a plan. */
export const updatePlanSchema = z
  .strictObject({
    nameEn: text(40),
    nameHi: text(40),
    pricePaise,
    timelineEn: text(120),
    timelineHi: text(120),
    isActive: z.boolean(),
    sortOrder: z.number().int().min(0).max(99),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export type UpdatePlan = z.infer<typeof updatePlanSchema>;
