/**
 * What SMS (AWS SNS) and WhatsApp (Meta Cloud API) both do. `mobile` is always "+91XXXXXXXXXX"
 * (the shared mobile schema normalises it). Each returns the provider's message ID.
 */
export interface MobileSender {
  /** A login code. */
  sendOtp(mobile: string, code: string): Promise<string | null>;
  /** An order update: only the case number and a short fixed phrase (see ORDER_UPDATES). */
  sendUpdate(mobile: string, u: { caseNo: string; update: string }): Promise<string | null>;
}

/** A provider refused or could not be reached. The message never holds a number, code or provider text. */
export class MessageSendError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'MessageSendError';
  }
}

/**
 * WhatsApp first; if it refuses (or is not set up) and SMS is there, the same message goes by SMS.
 * `onFallback` gets a safe reason (no number, code or provider text), so an expired token is noticed.
 */
export async function whatsAppElseSms<T>(whatsapp: T | null, sms: T | null, send: (s: T) => Promise<string | null>, onFallback?: (reason: string) => void): Promise<string | null> {
  if (whatsapp) {
    try {
      return await send(whatsapp);
    } catch (e) {
      if (!sms) throw e;
      onFallback?.(e instanceof MessageSendError ? e.message : e instanceof Error ? e.name : 'error');
    }
  }
  if (!sms) throw new Error('SMS sender is not configured');
  return send(sms);
}
