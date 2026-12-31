import { z } from 'zod';
import { emailSchema, mobileSchema, otpCodeSchema, uuidSchema } from './fields.js';
import { ORDER_STATES } from './orders.js';

export * from './fields.js';
export * from './catalogue.js';
export * from './orders.js';
export * from './payments.js';
export * from './lawyers.js';
export * from './privacy.js';

// ───────────── Roles and fixed lists (shared by API and all frontends) ─────────────

export const ROLES = ['CUSTOMER', 'ADMIN', 'LAWYER'] as const;
export type Role = (typeof ROLES)[number];

export const LAWYER_WORK_TYPES = ['DRAFT', 'NOTARY', 'STAMP', 'NEWS'] as const;
export type LawyerWorkType = (typeof LAWYER_WORK_TYPES)[number];

export const LANGUAGES = ['EN', 'HI'] as const;

/** Version of the privacy notice shown with the consent box. Bump it when the notice text changes. */
export const PRIVACY_NOTICE_VERSION = '2026-12-v4'; // v2: SMS by AWS, WhatsApp by Meta; v3: one advocate handles the case and checks the documents; v4: access logs kept 180 days

// ───────────── Auth request bodies (strict: unknown keys are rejected) ─────────────

export const customerOtpRequestSchema = z.strictObject({
  mobile: mobileSchema,
  /** what the customer asked for; the API uses it if it is set up, else the other one */
  channel: z.enum(['SMS', 'WHATSAPP']).optional(),
});
export type CustomerOtpRequest = z.infer<typeof customerOtpRequestSchema>;

export const customerOtpVerifySchema = z.strictObject({
  challengeId: uuidSchema,
  mobile: mobileSchema,
  code: otpCodeSchema,
  /** Required the first time (new account). Must be explicit `true`; never pre-ticked. */
  consent: z
    .strictObject({
      processing: z.literal(true),
      marketing: z.boolean().default(false),
      language: z.enum(LANGUAGES).default('EN'),
      noticeVersion: z.string().max(32),
    })
    .optional(),
});
export type CustomerOtpVerify = z.infer<typeof customerOtpVerifySchema>;

export const staffLoginSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(128),
});
export type StaffLogin = z.infer<typeof staffLoginSchema>;

export const staffVerifySchema = z.strictObject({
  challengeId: uuidSchema,
  code: otpCodeSchema,
});
export type StaffVerify = z.infer<typeof staffVerifySchema>;

// ───────────── Lists ─────────────

/** Keyset pagination: `cursor` is opaque (returned by the previous page). */
export const pageQuerySchema = z.strictObject({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

export const adminOrderListQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
  state: z.enum(ORDER_STATES).optional(),
  /** what waits for the admin: a paid order without a lawyer, a cancelled one with money to give back, a closed one whose lawyer's fee is not approved */
  needs: z.enum(['lawyer', 'refund', 'fee']).optional(),
  /** a case number (NS-1001), or the customer's exact mobile or email (matched by blind index) */
  q: z.string().trim().min(1).max(254).optional(),
});
export type AdminOrderListQuery = z.infer<typeof adminOrderListQuerySchema>;
export * from './sealed.js';
