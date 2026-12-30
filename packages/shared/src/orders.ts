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
  /** the stage the admin sees now; a stale screen (or a double click) cannot skip two stages */
  fromStageKey: z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/),
});
export type AdvanceStage = z.infer<typeof advanceStageSchema>;

export const holdOrderSchema = z.strictObject({ reason: z.enum(HOLD_REASONS) });
export type HoldOrder = z.infer<typeof holdOrderSchema>;

export const cancelOrderSchema = z.strictObject({ reason: z.enum(CANCEL_REASONS) });
export type CancelOrder = z.infer<typeof cancelOrderSchema>;

export const rejectDocumentSchema = z.strictObject({
  /** shown to the customer, e.g. "Old name is not readable" */
  reason: z.string().trim().min(3).max(300),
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
