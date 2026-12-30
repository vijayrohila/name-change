import { z } from 'zod';
import { emailSchema, passwordSchema, uuidSchema } from './fields.js';

const WORK_TYPES = ['DRAFT', 'NOTARY', 'STAMP', 'NEWS'] as const;
const pageShape = {
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
};

// ───────────── Lawyers (added by the admin only) ─────────────

const registrationNo = z.string().trim().regex(/^[A-Za-z0-9/ .-]{3,40}$/, 'Letters, digits, / . - only');

export const bankDetailsSchema = z.strictObject({
  holder: z.string().trim().min(2).max(100),
  accountNumber: z.string().regex(/^\d{9,18}$/, '9 to 18 digits'),
  ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'A valid IFSC code'),
});
export type BankDetails = z.infer<typeof bankDetailsSchema>;

export const newLawyerSchema = z
  .strictObject({
    email: emailSchema,
    name: z.string().trim().min(2).max(100),
    /** first password, shared with the lawyer in person; they change it after logging in */
    password: passwordSchema,
    city: z.string().trim().min(2).max(60),
    barCouncilNo: registrationNo,
    notaryRegNo: registrationNo.optional(),
    workTypes: z.array(z.enum(WORK_TYPES)).min(1).max(4).refine((v) => new Set(v).size === v.length, 'Each work type once'),
    payoutPerTaskPaise: z.number().int().min(0).max(10_000_000),
    bank: bankDetailsSchema.optional(),
  })
  .refine((l) => !l.workTypes.includes('NOTARY') || Boolean(l.notaryRegNo), { path: ['notaryRegNo'], message: 'Notary work needs the notary registration number' });
export type NewLawyer = z.infer<typeof newLawyerSchema>;

/**
 * The admin edits a lawyer: the whole profile is sent (no password: the lawyer keeps their own).
 * `notaryRegNo: null` clears it; `bank: null` removes the bank details.
 */
export const updateLawyerSchema = z
  .strictObject({
    email: emailSchema,
    name: z.string().trim().min(2).max(100),
    city: z.string().trim().min(2).max(60),
    barCouncilNo: registrationNo,
    notaryRegNo: registrationNo.nullable(),
    workTypes: z.array(z.enum(WORK_TYPES)).min(1).max(4).refine((v) => new Set(v).size === v.length, 'Each work type once'),
    payoutPerTaskPaise: z.number().int().min(0).max(10_000_000),
    bank: bankDetailsSchema.nullable(),
  })
  .refine((l) => !l.workTypes.includes('NOTARY') || Boolean(l.notaryRegNo), { path: ['notaryRegNo'], message: 'Notary work needs the notary registration number' });
export type UpdateLawyer = z.infer<typeof updateLawyerSchema>;

/** The admin gives a lawyer a temporary password; the lawyer must replace it at the next login. */
export const resetLawyerPasswordSchema = z.strictObject({ password: passwordSchema });
export type ResetLawyerPassword = z.infer<typeof resetLawyerPasswordSchema>;

export const lawyerListQuerySchema = z.strictObject({
  ...pageShape,
  /** the admin's lawyer list loads them all at once (a few hundred at most) so its table search finds anyone */
  limit: z.coerce.number().int().min(1).max(200).default(20),
  workType: z.enum(WORK_TYPES).optional(),
  city: z.string().trim().min(2).max(60).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});
export type LawyerListQuery = z.infer<typeof lawyerListQuerySchema>;

// ───────────── Tasks ─────────────

export const TASK_DECLINE_REASONS = ['TOO_BUSY', 'NOT_MY_AREA', 'CONFLICT_OF_INTEREST', 'OTHER'] as const;
export const TASK_RETURN_REASONS = ['WRONG_FILE', 'INCOMPLETE', 'POOR_QUALITY', 'DETAILS_WRONG', 'OTHER'] as const;

/** A 10-digit Indian mobile (with or without +91 / spaces) or an email address. */
const MOBILE_IN_TEXT = /(?<!\d)(?:\+?91[\s-]?|0)?[6-9](?:[\s-]?\d){9}(?!\d)/;
const EMAIL_IN_TEXT = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;

/** Lawyers never get customer contact details (docs/FLOW.md): briefs are checked for them. */
export function containsContactDetails(text: string): boolean {
  return MOBILE_IN_TEXT.test(text) || EMAIL_IN_TEXT.test(text);
}

export const assignTaskSchema = z.strictObject({
  lawyerId: uuidSchema,
  workType: z.enum(WORK_TYPES),
  dueAt: z.iso.datetime({ offset: true }),
  /** what to do, with the minimum case details; no mobile, email or address */
  brief: z
    .string()
    .trim()
    .min(10)
    .max(4000)
    .refine((t) => !containsContactDetails(t), 'Remove the mobile number or email: lawyers must not receive contact details'),
  /** defaults to the lawyer's per-task rate */
  payoutPaise: z.number().int().min(0).max(10_000_000).optional(),
});
export type AssignTask = z.infer<typeof assignTaskSchema>;

export const declineTaskSchema = z.strictObject({ reason: z.enum(TASK_DECLINE_REASONS) });
export type DeclineTask = z.infer<typeof declineTaskSchema>;

export const returnTaskSchema = z.strictObject({ reason: z.enum(TASK_RETURN_REASONS) });
export type ReturnTask = z.infer<typeof returnTaskSchema>;

export const lawyerTaskQuerySchema = z.strictObject({
  ...pageShape,
  /** open = new, accepted, submitted or returned; closed = the rest */
  scope: z.enum(['open', 'closed']).default('open'),
});
export type LawyerTaskQuery = z.infer<typeof lawyerTaskQuerySchema>;

// ───────────── Payouts ─────────────

const day = z.iso.date();

export const createPayoutSchema = z
  .strictObject({ lawyerId: uuidSchema, periodStart: day, periodEnd: day })
  .refine((p) => p.periodEnd >= p.periodStart, { path: ['periodEnd'], message: 'End is before start' });
export type CreatePayout = z.infer<typeof createPayoutSchema>;

export const markPayoutPaidSchema = z.strictObject({
  /** bank transfer reference (UTR) */
  referenceNo: z.string().trim().regex(/^[A-Za-z0-9-]{4,40}$/),
});
export type MarkPayoutPaid = z.infer<typeof markPayoutPaidSchema>;

export const payoutListQuerySchema = z.strictObject({
  ...pageShape,
  status: z.enum(['PENDING', 'PAID']).optional(),
});
export type PayoutListQuery = z.infer<typeof payoutListQuerySchema>;

// ───────────── Staff password ─────────────

export const changePasswordSchema = z
  .strictObject({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema })
  .refine((p) => p.currentPassword !== p.newPassword, { path: ['newPassword'], message: 'Choose a different password' });
export type ChangePassword = z.infer<typeof changePasswordSchema>;

/** Admin panel: add another admin. They set their own password at the first login. */
export const newAdminSchema = z.strictObject({
  email: emailSchema,
  name: z.string().trim().min(2).max(100),
  /** first password, shared in person; replaced at the first login */
  password: passwordSchema,
});
export type NewAdmin = z.infer<typeof newAdminSchema>;
