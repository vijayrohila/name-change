export interface SmsSender {
  /** Sends a login code. `mobile` is "+91XXXXXXXXXX". Returns the provider's message reference. */
  sendOtp(mobile: string, code: string): Promise<string | null>;
  /** Sends any other DLT-approved template with its variables filled in. */
  sendTemplate(mobile: string, templateId: string, vars: Record<string, string>): Promise<string | null>;
}

export interface Msg91Config {
  authKey: string;
  otpTemplateId: string;
  otpVar: string;
  baseUrl: string;
  timeoutMs?: number;
}

export class SmsSendError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'SmsSendError';
  }
}

/**
 * MSG91 "flow" API: POST /api/v5/flow with a DLT-approved template.
 * The template text (sender ID, wording) is set up in the MSG91 panel; we only fill the code.
 * Verify the field names against your MSG91 account before go-live.
 */
export class Msg91Sms implements SmsSender {
  constructor(
    private readonly cfg: Msg91Config,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  sendOtp(mobile: string, code: string): Promise<string | null> {
    return this.sendTemplate(mobile, this.cfg.otpTemplateId, { [this.cfg.otpVar]: code });
  }

  async sendTemplate(mobile: string, templateId: string, vars: Record<string, string>): Promise<string | null> {
    const res = await this.fetchFn(new URL('/api/v5/flow', this.cfg.baseUrl), {
      method: 'POST',
      headers: { authkey: this.cfg.authKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        template_id: templateId,
        short_url: '0',
        recipients: [{ ...vars, mobiles: mobile.replace(/^\+/, '') }],
      }),
      signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 8_000),
    });
    const body = (await res.json().catch(() => ({}))) as { type?: string; message?: string };
    // The error message never includes the mobile number or the template variables.
    if (!res.ok || body.type === 'error') throw new SmsSendError(`MSG91 rejected the request (HTTP ${res.status})`, res.status);
    return typeof body.message === 'string' ? body.message.slice(0, 100) : null;
  }
}
