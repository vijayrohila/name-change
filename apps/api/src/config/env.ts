import { z } from 'zod';
import { GST_STATE_CODES } from '../invoices/gst.js';

const key32 = z
  .string()
  .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be a base64-encoded 32-byte key');

/**
 * Every setting the API reads. Parsed once at start-up: a missing or invalid value stops the
 * process before it serves any request. Values are never printed.
 */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),

    WEB_URL: z.url(),
    ADMIN_URL: z.url(),
    LAWYER_URL: z.url(),

    DATABASE_URL: z.string().min(1),

    /** Current AES-256-GCM data key (local/dev). In production it is unwrapped from AWS KMS. */
    DATA_KEY_B64: key32,
    DATA_KEY_VERSION: z.coerce.number().int().min(1).max(255).default(1),
    /** Older keys kept for decryption during rotation: "1:<b64>,2:<b64>" */
    OLD_DATA_KEYS: z.string().default(''),
    /** Separate key for blind indexes and OTP hashing (never the data key). */
    BLIND_INDEX_KEY_B64: key32,

    JWT_ACCESS_SECRET: z.string().min(32),
    OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
    /** Development only: print OTP codes to the console instead of sending them. */
    OTP_DEV_ECHO: z.stringbool().default(false),
    /** Development only (scripts and curl): accept unencrypted login and signup bodies. */
    AUTH_PLAINTEXT_OK: z.stringbool().default(false),
    /** most login codes the whole system sends in an hour (SMS bill protection) */
    OTP_GLOBAL_HOURLY_MAX: z.coerce.number().int().min(10).max(100_000).default(500),
    /** address the API listens on: Caddy on the same server is the only client */
    API_HOST: z.string().default('127.0.0.1'),

    /** Background queue (pg-boss, on the same PostgreSQL). Tests turn it off. */
    QUEUE_ENABLED: z.stringbool().default(true),

    /**
     * SMS via AWS SNS (same AWS keys and region as SES/S3). Indian SMS needs DLT registration:
     * the sender ID (header), the principal entity ID and one approved template per message.
     * The text sent must match the approved template word for word: {code}, {case} and {update}
     * stand where the template has {#var#}.
     */
    SNS_SENDER_ID: z.string().regex(/^(?=.*[A-Za-z])[A-Za-z0-9-]{3,11}$/, 'must be the DLT header, e.g. NAAMST').optional(),
    SNS_DLT_ENTITY_ID: z.string().regex(/^\d{10,25}$/, 'must be the DLT principal entity ID (digits)').optional(),
    SNS_OTP_TEMPLATE_ID: z.string().regex(/^\d{10,25}$/, 'must be the DLT template ID (digits)').optional(),
    SNS_OTP_TEXT: z
      .string()
      .refine((s) => s.includes('{code}'), 'must contain {code}')
      .default('{code} is your NaamSaathi login code. It is valid for 5 minutes. Do not share it with anyone. - NaamSaathi'),
    /** Order updates by SMS (when WhatsApp updates are not set up). Empty = no SMS updates. */
    SNS_UPDATE_TEMPLATE_ID: z.string().regex(/^\d{10,25}$/, 'must be the DLT template ID (digits)').optional(),
    SNS_UPDATE_TEXT: z
      .string()
      .refine((s) => s.includes('{case}') && s.includes('{update}'), 'must contain {case} and {update}')
      .default('Your NaamSaathi case {case} has an update: {update}. Details: naamsaathi.com/my-orders - NaamSaathi'),

    /**
     * WhatsApp via Meta's WhatsApp Cloud API. Business messages must use templates approved in
     * WhatsApp Manager: an Authentication template (copy-code button) for login codes, and a
     * Utility template with {{1}} = case number and {{2}} = update for order updates.
     */
    WHATSAPP_PHONE_NUMBER_ID: z.string().regex(/^\d{5,25}$/, 'must be the Phone number ID from WhatsApp Manager (digits)').optional(),
    /** a permanent System User token with whatsapp_business_messaging permission */
    WHATSAPP_ACCESS_TOKEN: z.string().min(20).optional(),
    WHATSAPP_OTP_TEMPLATE: z.string().regex(/^[a-z0-9_]{1,512}$/, 'must be the template name (lowercase, digits, _)').optional(),
    WHATSAPP_UPDATE_TEMPLATE: z.string().regex(/^[a-z0-9_]{1,512}$/, 'must be the template name (lowercase, digits, _)').optional(),
    /** language code the templates were approved in, e.g. en, en_US, hi */
    WHATSAPP_TEMPLATE_LANG: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/).default('en'),
    WHATSAPP_API_URL: z.url().default('https://graph.facebook.com/v26.0'),

    /** Email via AWS SES (Mumbai). Credentials come from the server's IAM role or the standard AWS_* variables. */
    AWS_REGION: z.string().default('ap-south-1'),
    SES_FROM_EMAIL: z.email().optional(),

    /** Private bucket for customer documents (Block Public Access ON, default SSE-KMS, versioning). */
    S3_DOCUMENTS_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/).optional(),
    /** Only for an S3-compatible server in development (e.g. MinIO); empty = AWS. */
    S3_ENDPOINT: z.url().optional(),
    S3_FORCE_PATH_STYLE: z.stringbool().default(false),

    /** Razorpay: the key id is public (sent to Checkout); both secrets stay on the server. */
    RAZORPAY_KEY_ID: z.string().regex(/^rzp_(test|live)_[A-Za-z0-9]+$/).optional(),
    RAZORPAY_KEY_SECRET: z.string().min(8).optional(),
    /** a different secret, set in the Razorpay dashboard for the webhook */
    RAZORPAY_WEBHOOK_SECRET: z.string().min(8).optional(),
    RAZORPAY_BASE_URL: z.url().default('https://api.razorpay.com'),

    /** The seller on every GST invoice (CGST Rule 46). Without them no invoice is issued. */
    SELLER_LEGAL_NAME: z.string().min(2).max(120).optional(),
    SELLER_GSTIN: z.string().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'must be a valid 15-character GSTIN').optional(),
    SELLER_ADDRESS: z.string().min(10).max(300).optional(),
    /** our state code, e.g. DL; decides CGST+SGST (same state) or IGST (other state) */
    SELLER_STATE_CODE: z.string().regex(/^[A-Z]{2}$/).optional(),
    /** SAC code of the service on the invoice; confirm with the chartered accountant */
    INVOICE_SAC: z.string().regex(/^\d{4,8}$/).default('9982'),

    /**
     * ClamAV daemon (clamd) for scanning every upload. Off when empty. clamd needs about 1 GB of
     * RAM; when it is set, an upload is refused while the scanner cannot be reached (fail closed).
     */
    CLAMAV_HOST: z.string().optional(),
    CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  })
  .superRefine((e, ctx) => {
    if (e.NODE_ENV === 'production' && e.OTP_DEV_ECHO) {
      ctx.addIssue({ code: 'custom', path: ['OTP_DEV_ECHO'], message: 'must be false in production' });
    }
    if (e.NODE_ENV === 'production' && e.AUTH_PLAINTEXT_OK) {
      ctx.addIssue({ code: 'custom', path: ['AUTH_PLAINTEXT_OK'], message: 'must be false in production' });
    }
    if (e.NODE_ENV === 'production') {
      for (const k of [
        // login codes always need SMS: not every customer has WhatsApp
        'SNS_SENDER_ID',
        'SNS_DLT_ENTITY_ID',
        'SNS_OTP_TEMPLATE_ID',
        'SES_FROM_EMAIL',
        'S3_DOCUMENTS_BUCKET',
        'RAZORPAY_KEY_ID',
        'RAZORPAY_KEY_SECRET',
        'RAZORPAY_WEBHOOK_SECRET',
        'SELLER_LEGAL_NAME',
        'SELLER_GSTIN',
        'SELLER_ADDRESS',
        'SELLER_STATE_CODE',
      ] as const) {
        if (!e[k]) ctx.addIssue({ code: 'custom', path: [k], message: 'is required in production' });
      }
      if (e.RAZORPAY_KEY_ID && !e.RAZORPAY_KEY_ID.startsWith('rzp_live_')) {
        ctx.addIssue({ code: 'custom', path: ['RAZORPAY_KEY_ID'], message: 'must be a live key in production' });
      }
      if (e.RAZORPAY_BASE_URL !== 'https://api.razorpay.com') {
        ctx.addIssue({ code: 'custom', path: ['RAZORPAY_BASE_URL'], message: 'must be https://api.razorpay.com in production' });
      }
      if (e.S3_ENDPOINT) ctx.addIssue({ code: 'custom', path: ['S3_ENDPOINT'], message: 'must be empty in production (AWS S3 only)' });
      if (!e.QUEUE_ENABLED) ctx.addIssue({ code: 'custom', path: ['QUEUE_ENABLED'], message: 'must be true in production' });
      for (const k of ['WEB_URL', 'ADMIN_URL', 'LAWYER_URL'] as const) {
        if (!e[k].startsWith('https://')) ctx.addIssue({ code: 'custom', path: [k], message: 'must be an https:// address in production' });
      }
    }
    // half a setup is a mistake, not "off": say what is missing
    const groups: [string, (keyof typeof e)[]][] = [
      ['SMS', ['SNS_SENDER_ID', 'SNS_DLT_ENTITY_ID', 'SNS_OTP_TEMPLATE_ID']],
      ['WhatsApp', ['WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN']],
    ];
    for (const [name, keys] of groups) {
      if (keys.some((k) => e[k]) && !keys.every((k) => e[k])) {
        for (const k of keys.filter((k) => !e[k])) ctx.addIssue({ code: 'custom', path: [k], message: `is needed for ${name} (the other ${name} settings are set)` });
      }
    }
    if (e.SNS_UPDATE_TEMPLATE_ID && !e.SNS_OTP_TEMPLATE_ID) ctx.addIssue({ code: 'custom', path: ['SNS_OTP_TEMPLATE_ID'], message: 'is needed for SMS updates' });
    if ((e.WHATSAPP_OTP_TEMPLATE || e.WHATSAPP_UPDATE_TEMPLATE) && !e.WHATSAPP_ACCESS_TOKEN) {
      ctx.addIssue({ code: 'custom', path: ['WHATSAPP_ACCESS_TOKEN'], message: 'is needed for the WhatsApp templates' });
    }
    if (e.WHATSAPP_ACCESS_TOKEN && !e.WHATSAPP_OTP_TEMPLATE && !e.WHATSAPP_UPDATE_TEMPLATE) {
      ctx.addIssue({ code: 'custom', path: ['WHATSAPP_OTP_TEMPLATE'], message: 'set WHATSAPP_OTP_TEMPLATE and/or WHATSAPP_UPDATE_TEMPLATE' });
    }
    if (e.NODE_ENV === 'production' && !e.WHATSAPP_API_URL.startsWith('https://graph.facebook.com/')) {
      ctx.addIssue({ code: 'custom', path: ['WHATSAPP_API_URL'], message: 'must be https://graph.facebook.com/<version> in production' });
    }
    if (e.SELLER_GSTIN && e.SELLER_STATE_CODE && GST_STATE_CODES[e.SELLER_STATE_CODE] !== e.SELLER_GSTIN.slice(0, 2)) {
      ctx.addIssue({ code: 'custom', path: ['SELLER_STATE_CODE'], message: 'does not match the first two digits of SELLER_GSTIN' });
    }
    if (e.RAZORPAY_KEY_SECRET && e.RAZORPAY_KEY_SECRET === e.RAZORPAY_WEBHOOK_SECRET) {
      ctx.addIssue({ code: 'custom', path: ['RAZORPAY_WEBHOOK_SECRET'], message: 'must differ from RAZORPAY_KEY_SECRET' });
    }
    if (e.DATA_KEY_B64 === e.BLIND_INDEX_KEY_B64) {
      ctx.addIssue({ code: 'custom', path: ['BLIND_INDEX_KEY_B64'], message: 'must differ from DATA_KEY_B64' });
    }
  });

export type Env = z.infer<typeof envSchema>;

export const ENV = Symbol('ENV');

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // A setting left empty in .env (`S3_ENDPOINT=`) means "not set", not an empty value: optional
  // settings then take their default, and required ones are reported as missing.
  const given = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ''));
  const parsed = envSchema.safeParse(given);
  if (!parsed.success) {
    // Names and reasons only; never the values.
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${problems}`);
  }
  return parsed.data;
}
