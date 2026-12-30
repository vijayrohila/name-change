import type { OtpChannelName } from './notification.service.js';
import type { EmailSender } from './ses.email.js';
import { whatsAppElseSms, type MobileSender } from './mobile-sender.js';

/** What sits in the queue: only IDs and an encrypted payload, never a readable mobile, email or code. */
export interface OtpJob {
  logId: string;
  payloadEnc: string; // base64 of AES-GCM ciphertext of OtpPayload
}

export interface OtpPayload {
  channel: OtpChannelName;
  to: string;
  code: string;
  /** what the code is for (the email wording differs); login when absent */
  purpose?: 'LOGIN' | 'EMAIL_VERIFY';
  /** ms epoch; codes older than this are not worth sending */
  expiresAt: number;
}

export interface OtpDeliveryDeps {
  decrypt: (payloadEnc: string) => OtpPayload;
  sms: Pick<MobileSender, 'sendOtp'> | null;
  whatsapp: Pick<MobileSender, 'sendOtp'> | null;
  email: Pick<EmailSender, 'sendOtp'> | null;
  markSent: (logId: string, providerMsgId: string | null) => Promise<void>;
  markFailed: (logId: string, reason: string) => Promise<void>;
  /** WhatsApp failed and SMS was used: a safe reason for the log */
  onFallback?: (reason: string) => void;
  now?: () => number;
}

/**
 * Sends one OTP job. Throwing makes pg-boss retry it (with back-off); a code that has already
 * expired is dropped instead of retried.
 */
export async function deliverOtp(job: OtpJob, deps: OtpDeliveryDeps): Promise<void> {
  const p = deps.decrypt(job.payloadEnc);
  if (p.expiresAt <= (deps.now ?? Date.now)()) {
    await deps.markFailed(job.logId, 'expired before delivery');
    return;
  }
  try {
    let ref: string | null;
    if (p.channel === 'EMAIL') {
      if (!deps.email) throw new Error('email sender is not configured');
      ref = await deps.email.sendOtp(p.to, p.code, p.purpose ?? 'LOGIN');
    } else {
      ref = await whatsAppElseSms(p.channel === 'WHATSAPP' ? deps.whatsapp : null, deps.sms, (s) => s.sendOtp(p.to, p.code), deps.onFallback);
    }
    await deps.markSent(job.logId, ref);
  } catch (e) {
    // only the error type and HTTP status: a provider's message can contain the address
    const status = (e as { status?: unknown; $metadata?: { httpStatusCode?: unknown } } | null)?.status ?? (e as { $metadata?: { httpStatusCode?: unknown } } | null)?.$metadata?.httpStatusCode;
    const reason = `${e instanceof Error ? e.name : 'Error'}${typeof status === 'number' ? ` (HTTP ${status})` : ''}`;
    await deps.markFailed(job.logId, reason.slice(0, 200));
    throw new Error(`Delivery failed: ${reason}`);
  }
}
