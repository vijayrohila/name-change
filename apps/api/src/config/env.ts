import { z } from 'zod';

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

    /** Background queue (pg-boss, on the same PostgreSQL). Tests turn it off. */
    QUEUE_ENABLED: z.stringbool().default(true),

    /** SMS via MSG91 flow API with a DLT-approved OTP template. */
    MSG91_AUTH_KEY: z.string().optional(),
    MSG91_OTP_TEMPLATE_ID: z.string().optional(),
    /** Name of the variable in the MSG91 template that holds the code (case-sensitive). */
    MSG91_OTP_VAR: z.string().default('otp'),
    /**
     * DLT template for order updates, e.g. "Your NaamSaathi case ##case## has an update: ##update##.
     * Details: naamsaathi.com/my-orders". Empty = order updates go by email only.
     */
    MSG91_UPDATE_TEMPLATE_ID: z.string().optional(),
    MSG91_BASE_URL: z.url().default('https://control.msg91.com'),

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
  })
  .superRefine((e, ctx) => {
    if (e.NODE_ENV === 'production' && e.OTP_DEV_ECHO) {
      ctx.addIssue({ code: 'custom', path: ['OTP_DEV_ECHO'], message: 'must be false in production' });
    }
    if (e.NODE_ENV === 'production') {
      for (const k of [
        'MSG91_AUTH_KEY',
        'MSG91_OTP_TEMPLATE_ID',
        'SES_FROM_EMAIL',
        'S3_DOCUMENTS_BUCKET',
        'RAZORPAY_KEY_ID',
        'RAZORPAY_KEY_SECRET',
        'RAZORPAY_WEBHOOK_SECRET',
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
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    // Names and reasons only; never the values.
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${problems}`);
  }
  return parsed.data;
}
