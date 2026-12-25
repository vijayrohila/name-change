import { z } from 'zod';

/**
 * DPDP Act 2023 + DPDP Rules 2025: the customer's rights (access, correction, erasure, nomination,
 * grievance) and consent that is as easy to withdraw as to give (docs/FLOW.md 12a).
 */

export const DATA_REQUEST_TYPES = ['ACCESS', 'CORRECTION', 'ERASURE', 'NOMINATION', 'GRIEVANCE'] as const;
export type DataRequestTypeName = (typeof DATA_REQUEST_TYPES)[number];

/** Our answer target. The Rules allow at most 90 days for a grievance; we aim for 30 for every request. */
export const DATA_REQUEST_DUE_DAYS = 30;
/** Open requests one customer may have at a time. */
export const MAX_OPEN_DATA_REQUESTS = 5;

export const createDataRequestSchema = z.strictObject({
  type: z.enum(DATA_REQUEST_TYPES),
  /** what to correct, whom to nominate, what the grievance is (stored encrypted) */
  details: z.string().trim().min(10).max(2000),
});
export type CreateDataRequest = z.infer<typeof createDataRequestSchema>;

export const marketingConsentSchema = z.strictObject({
  /** true = give, false = withdraw; never pre-ticked on the website */
  give: z.boolean(),
  language: z.enum(['EN', 'HI']).default('EN'),
  noticeVersion: z.string().max(32),
});
export type MarketingConsent = z.infer<typeof marketingConsentSchema>;

export const processingConsentSchema = z.strictObject({
  processing: z.literal(true),
  language: z.enum(['EN', 'HI']).default('EN'),
  noticeVersion: z.string().max(32),
});
export type ProcessingConsent = z.infer<typeof processingConsentSchema>;

export const respondDataRequestSchema = z.strictObject({
  /** shown to the customer (stored encrypted) */
  response: z.string().trim().min(10).max(4000),
  /** false = still working on it (status IN_PROGRESS) */
  close: z.boolean(),
});
export type RespondDataRequest = z.infer<typeof respondDataRequestSchema>;

export const dataRequestListQuerySchema = z.strictObject({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  status: z.enum(['OPEN', 'IN_PROGRESS', 'CLOSED']).optional(),
});
export type DataRequestListQuery = z.infer<typeof dataRequestListQuerySchema>;
