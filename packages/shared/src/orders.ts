import { z } from 'zod';
import { fieldKeySchema, itemKeySchema, SERVICE_ID_RX } from './catalogue.js';
import { pincodeSchema, stateCodeSchema } from './fields.js';
import { containsContactDetails } from './lawyers.js';

export const ORDER_STATES = ['PAYMENT_PENDING', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED', 'REFUNDED'] as const;
export type OrderStateName = (typeof ORDER_STATES)[number];

/** Orders in these states still accept document uploads. */
export const OPEN_ORDER_STATES = ['PAYMENT_PENDING', 'IN_PROGRESS', 'ON_HOLD'] as const satisfies readonly OrderStateName[];

/** Shown to people as NS-1001. */
export const formatCaseNo = (caseNumber: number): string => `NS-${caseNumber}`;
/** "NS-1001", "ns 1001" or "1001" → 1001; anything else → null. */
export function parseCaseNo(input: string): number | null {
  const m = /^\s*(?:ns[\s-]*)?(\d{1,9})\s*$/i.exec(input);
  const n = m ? Number(m[1]) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

// ───────────── Placing an order ─────────────

export const deliveryAddressSchema = z.strictObject({
  name: z.string().trim().min(2).max(100),
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(80),
  stateCode: stateCodeSchema.exclude(['NRI']),
  pincode: pincodeSchema,
});
export type DeliveryAddress = z.infer<typeof deliveryAddressSchema>;

/** Steps at which papers are collected from or sent to the customer: the lawyer sees the address only then. */
export const ADDRESS_STAGES: readonly string[] = ['ORIGINALS_COLLECTED', 'FILE_DISPATCHED', 'DISPATCHED', 'DELIVERED'];

/** Values are checked again against the service's own form (buildFormValidator) on the server. */
const answerValueSchema = z.union([z.string().max(2000), z.number(), z.array(z.string().max(60)).max(30)]);

export const createOrderSchema = z.strictObject({
  serviceId: z.string().regex(SERVICE_ID_RX),
  planCode: itemKeySchema.optional(),
  caseType: itemKeySchema.optional(),
  stateCode: stateCodeSchema,
  answers: z.record(fieldKeySchema, answerValueSchema),
  delivery: deliveryAddressSchema.optional(),
  /** minor cases: "I am the parent or lawful guardian" (never pre-ticked) */
  guardianConsent: z.literal(true).optional(),
});
export type CreateOrder = z.infer<typeof createOrderSchema>;

// ───────────── Documents ─────────────

/** JPG / PNG / PDF only (docs/FLOW.md 5); the server checks the file's real type from its first bytes. */
export const DOCUMENT_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export type DocumentMimeType = (typeof DOCUMENT_MIME_TYPES)[number];
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
/** Uploads per checklist item per order, re-uploads included. */
export const MAX_DOCUMENT_REVISIONS = 5;

export const uploadIntentSchema = z.strictObject({
  docTypeKey: itemKeySchema,
  fileName: z.string().trim().min(1).max(150),
  mimeType: z.enum(DOCUMENT_MIME_TYPES),
  sizeBytes: z.number().int().min(1).max(MAX_DOCUMENT_BYTES, 'The file is larger than 5 MB'),
});
export type UploadIntent = z.infer<typeof uploadIntentSchema>;

export const uploadCompleteSchema = z.strictObject({
  uploadToken: z.string().min(20).max(4000),
});
export type UploadComplete = z.infer<typeof uploadCompleteSchema>;

// ───────────── Finished papers (uploaded by the case's lawyer, downloaded by the customer) ─────────────

export const FINISHED_FILES = {
  SIGNED_DOCUMENT: { en: 'Notarised or stamped document', hi: 'नोटरी या स्टांप किया दस्तावेज़' },
  NEWSPAPER: { en: 'Newspaper cutting', hi: 'अख़बार की कटिंग' },
  GAZETTE: { en: 'Gazette copy', hi: 'गजट की कॉपी' },
  RECEIPT: { en: 'Receipt (application or booking)', hi: 'रसीद (आवेदन या बुकिंग)' },
  UPDATED_DOCUMENT: { en: 'Corrected or updated document', hi: 'सुधरा या अपडेट हुआ दस्तावेज़' },
  DELIVERY_PROOF: { en: 'Proof of delivery', hi: 'डिलीवरी का सबूत' },
  COURIER: { en: 'Courier receipt', hi: 'कूरियर की रसीद' },
  OTHER: { en: 'Other document', hi: 'अन्य दस्तावेज़' },
} as const;
export type FinishedFileKind = keyof typeof FINISHED_FILES;
export const FINISHED_FILE_KINDS = Object.keys(FINISHED_FILES) as [FinishedFileKind, ...FinishedFileKind[]];

/** One current file of each kind: a new one replaces the old. */
export const finishedFileIntentSchema = uploadIntentSchema.omit({ docTypeKey: true }).extend({ kind: z.enum(FINISHED_FILE_KINDS) });
export type FinishedFileIntent = z.infer<typeof finishedFileIntentSchema>;

// ───────────── Courier ─────────────

/** `url`: the company's own tracking page; {no} is the tracking number where the page takes it in the address. */
export const CARRIERS = {
  DELHIVERY: { name: 'Delhivery', url: 'https://www.delhivery.com/track-v2/package/{no}' },
  BLUE_DART: { name: 'Blue Dart', url: 'https://www.bluedart.com/tracking' },
  DTDC: { name: 'DTDC', url: 'https://www.dtdc.com/track-your-shipment/' },
  INDIA_POST: { name: 'India Post (Speed Post)', url: 'https://www.indiapost.gov.in/' },
  XPRESSBEES: { name: 'XpressBees', url: 'https://www.xpressbees.com/shipment/tracking' },
  OTHER: { name: 'Other courier', url: null },
  /** no courier: handed over by the lawyer (or, for originals, by the customer) */
  HAND: { name: 'Given in person', url: null },
} as const;
export type CarrierKey = keyof typeof CARRIERS;
export const CARRIER_KEYS = Object.keys(CARRIERS) as [CarrierKey, ...CarrierKey[]];
export const carrierUrl = (key: string, trackingNo: string): string | null => CARRIERS[key as CarrierKey]?.url?.replace('{no}', encodeURIComponent(trackingNo)) ?? null;

/** The step at which originals come from the customer; at the other ADDRESS_STAGES papers go to them. */
export const COLLECT_STAGE = 'ORIGINALS_COLLECTED';

const istDay = (offsetDays = 0) => new Date(Date.now() + 5.5 * 3_600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);
export const courierSchema = z
  .strictObject({
    carrier: z.enum(CARRIER_KEYS, 'Choose the courier company'),
    /** only for OTHER */
    carrierName: z.string().trim().min(2, 'Write the company name').max(40).regex(/^[A-Za-z0-9 .&-]+$/, 'Letters and digits only').optional(),
    trackingNo: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{6,30}$/, 'The tracking number has 6 to 30 letters or digits')
      .optional(),
    /** India-time day it was handed over */
    sentOn: z.iso.date('Choose the date'),
  })
  .refine((c) => c.carrier === 'HAND' || Boolean(c.trackingNo), { path: ['trackingNo'], message: 'Enter the tracking number' })
  .refine((c) => c.carrier !== 'OTHER' || Boolean(c.carrierName), { path: ['carrierName'], message: 'Write the company name' })
  .refine((c) => c.sentOn <= istDay() && c.sentOn >= istDay(-60), { path: ['sentOn'], message: 'Choose today or an earlier day' });
export type CourierInput = z.infer<typeof courierSchema>;

// ───────────── What each step needs before it is done ─────────────

export type StepTask =
  /** a finished paper of this kind is uploaded for the customer */
  | { type: 'file'; kind: FinishedFileKind }
  /** papers sent or handed over; `arrived`: and the receiver has them */
  | { type: 'courier'; direction: 'FROM_CUSTOMER' | 'TO_CUSTOMER'; arrived: boolean }
  /** at least one draft is written */
  | { type: 'draft' }
  /** nothing to show for it: the lawyer ticks what they have done */
  | { type: 'confirm'; text: string };

/** Every step a lawyer finishes by hand, in all services. (Payment, documents, checking and approval steps finish by themselves.) */
export const STEP_TASKS: Readonly<Record<string, StepTask>> = {
  AFFIDAVIT_NOTARISED: { type: 'file', kind: 'SIGNED_DOCUMENT' },
  PRINTED_NOTARISED: { type: 'file', kind: 'SIGNED_DOCUMENT' },
  NOTARISED: { type: 'file', kind: 'SIGNED_DOCUMENT' },
  GENERATED: { type: 'file', kind: 'SIGNED_DOCUMENT' },
  SIGNED: { type: 'file', kind: 'SIGNED_DOCUMENT' },
  NEWSPAPER_PUBLISHED: { type: 'file', kind: 'NEWSPAPER' },
  PUBLISHED: { type: 'file', kind: 'NEWSPAPER' },
  CLIPPING_SENT: { type: 'file', kind: 'NEWSPAPER' },
  AD_BOOKED: { type: 'file', kind: 'RECEIPT' },
  GAZETTE_SUBMITTED: { type: 'file', kind: 'RECEIPT' },
  APPLICATION_FILED: { type: 'file', kind: 'RECEIPT' },
  APPLICATIONS_FILED: { type: 'file', kind: 'RECEIPT' },
  GAZETTE_PUBLISHED: { type: 'file', kind: 'GAZETTE' },
  CORRECTED: { type: 'file', kind: 'UPDATED_DOCUMENT' },
  UPDATED: { type: 'file', kind: 'UPDATED_DOCUMENT' },
  NOTICE_SENT: { type: 'file', kind: 'COURIER' },
  DELIVERY_CONFIRMED: { type: 'file', kind: 'DELIVERY_PROOF' },
  ADVOCATE_DRAFTING: { type: 'draft' },
  ORIGINALS_COLLECTED: { type: 'courier', direction: 'FROM_CUSTOMER', arrived: true },
  FILE_DISPATCHED: { type: 'courier', direction: 'TO_CUSTOMER', arrived: false },
  DISPATCHED: { type: 'courier', direction: 'TO_CUSTOMER', arrived: false },
  DELIVERED: { type: 'courier', direction: 'TO_CUSTOMER', arrived: true },
  DETAILS_CHECKED: { type: 'confirm', text: 'I have checked every detail the customer filled in.' },
  FILE_PREPARED: { type: 'confirm', text: 'The complete Gazette file is printed, signed and ready to send.' },
  PRINTED: { type: 'confirm', text: 'The e-stamp paper is printed and I have checked the print.' },
  STAMPED_PRINTED: { type: 'confirm', text: 'The agreement is printed on e-stamp paper and ready to sign.' },
};
/** A step added later without its own rule still needs a deliberate tick. */
export const stepTask = (key: string): StepTask => STEP_TASKS[key] ?? { type: 'confirm', text: 'I have completed this step.' };

/**
 * Why the step cannot be finished yet, or null. The lawyer's page and the API use this same check.
 */
export function stepMissing(
  key: string,
  have: { files: readonly { kind: string }[]; couriers: readonly { direction: string; receivedAt: unknown }[]; drafts: number; confirmed: boolean },
): { code: string; message: string } | null {
  const task = stepTask(key);
  switch (task.type) {
    case 'file':
      return have.files.some((f) => f.kind === task.kind) ? null : { code: 'FILE_NEEDED', message: `Upload this first: ${FINISHED_FILES[task.kind].en.toLowerCase()}.` };
    case 'draft':
      return have.drafts > 0 ? null : { code: 'DRAFT_NEEDED', message: 'Write the draft and send it to the customer first.' };
    case 'confirm':
      return have.confirmed ? null : { code: 'CONFIRM_NEEDED', message: 'Tick the box to confirm this step first.' };
    case 'courier': {
      const parcels = have.couriers.filter((c) => c.direction === task.direction);
      const from = task.direction === 'FROM_CUSTOMER';
      if (!parcels.length) return { code: 'COURIER_NEEDED', message: from ? 'Add how the original papers come to you first: by courier or in person.' : 'Add how the papers go to the customer first: courier details, or given in person.' };
      if (task.arrived && parcels.some((c) => !c.receivedAt)) return { code: 'NOT_ARRIVED_YET', message: from ? 'The original papers are still on the way. Confirm below when you have them.' : 'The papers are still on the way. Mark them as delivered below, or wait for the customer to confirm.' };
      return null;
    }
  }
}

// ───────────── Drafts ─────────────

export const createDraftSchema = z.strictObject({
  kind: itemKeySchema,
  /** the full text the customer reads (affidavit, newspaper ad, agreement, notice). Lawyers print
   *  approved drafts, so a draft never carries a mobile number or an email address. */
  body: z
    .string()
    .trim()
    .min(20)
    .max(20_000)
    .refine((v) => !containsContactDetails(v), 'Remove mobile numbers and email addresses: lawyers see this text'),
});
export type CreateDraft = z.infer<typeof createDraftSchema>;

export const requestDraftChangesSchema = z.strictObject({
  message: z.string().trim().min(3).max(1000),
});
export type RequestDraftChanges = z.infer<typeof requestDraftChangesSchema>;

/** Print options for a draft PDF: empty space (mm) at the top of page 1 for the e-stamp header. */
export const draftPdfQuerySchema = z.strictObject({
  topSpaceMm: z.coerce.number().int().min(0).max(200).optional(),
});
export type DraftPdfQuery = z.infer<typeof draftPdfQuerySchema>;

// ───────────── Admin order actions (reasons are codes, so timelines hold no free text) ─────────────

export const HOLD_REASONS = ['WAITING_FOR_CUSTOMER', 'WAITING_FOR_GOVERNMENT', 'DOCUMENT_PROBLEM', 'PAYMENT_PROBLEM', 'CONSENT_WITHDRAWN', 'OTHER'] as const;
export const CANCEL_REASONS = ['CUSTOMER_REQUEST', 'NOT_ELIGIBLE', 'DUPLICATE_ORDER', 'NO_RESPONSE', 'CONSENT_WITHDRAWN', 'OTHER'] as const;

export const advanceStageSchema = z.strictObject({
  /** the stage the lawyer sees now; a stale screen (or a double click) cannot skip two stages */
  fromStageKey: z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/),
  /** the lawyer ticked the box of a step that leaves no paper behind (STEP_TASKS) */
  confirmed: z.literal(true).optional(),
});
export type AdvanceStage = z.infer<typeof advanceStageSchema>;

export const holdOrderSchema = z.strictObject({ reason: z.enum(HOLD_REASONS) });
export type HoldOrder = z.infer<typeof holdOrderSchema>;

export const cancelOrderSchema = z.strictObject({ reason: z.enum(CANCEL_REASONS) });
export type CancelOrder = z.infer<typeof cancelOrderSchema>;

export const rejectDocumentSchema = z.strictObject({
  /** shown to the customer, e.g. "Old name is not readable" */
  reason: z
    .string()
    .trim()
    .min(3)
    .max(300)
    .refine((v) => !containsContactDetails(v), 'Do not write a mobile number or email here'),
});
export type RejectDocument = z.infer<typeof rejectDocumentSchema>;

// ───────────── Customer profile ─────────────

/** Name and email for invoices and email updates (the mobile number is the login and does not change here). */
export const updateProfileSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(100).optional(),
    email: z.string().trim().toLowerCase().max(254).pipe(z.email()).optional(),
    language: z.enum(['EN', 'HI']).optional(),
  })
  .refine((p) => p.name !== undefined || p.email !== undefined || p.language !== undefined, 'Nothing to update');
export type UpdateProfile = z.infer<typeof updateProfileSchema>;

/** The code sent to a new email address (the address is used only after this). */
export const verifyEmailSchema = z.strictObject({
  challengeId: z.uuid(),
  code: z.string().regex(/^\d{6}$/),
});
export type VerifyEmail = z.infer<typeof verifyEmailSchema>;
