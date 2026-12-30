import { MessageSendError, type MobileSender } from './mobile-sender.js';

export interface WhatsAppConfig {
  /** Phone number ID from WhatsApp Manager (not the phone number itself) */
  phoneNumberId: string;
  /** permanent System User token */
  accessToken: string;
  /** Authentication template with a copy-code button; null: no login codes on WhatsApp */
  otpTemplate: string | null;
  /** Utility template, body {{1}} = case number, {{2}} = update; null: no updates on WhatsApp */
  updateTemplate: string | null;
  /** language the templates were approved in, e.g. en */
  language: string;
  /** e.g. https://graph.facebook.com/v26.0 */
  apiUrl: string;
  timeoutMs?: number;
}

type Component = { type: 'body' | 'button'; sub_type?: 'url'; index?: string; parameters: { type: 'text'; text: string }[] };

/**
 * WhatsApp through Meta's WhatsApp Cloud API: POST /{phone-number-id}/messages with an approved
 * template (business-initiated messages can only be templates). No SDK: one HTTPS call.
 */
export class WhatsAppCloud implements MobileSender {
  constructor(
    private readonly cfg: WhatsAppConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  get canSendOtp(): boolean {
    return Boolean(this.cfg.otpTemplate);
  }

  get canSendUpdates(): boolean {
    return Boolean(this.cfg.updateTemplate);
  }

  sendOtp(mobile: string, code: string): Promise<string | null> {
    if (!this.cfg.otpTemplate) throw new Error('WhatsApp login codes are not configured');
    // Authentication templates: the code fills the body and the copy-code button.
    return this.send(mobile, this.cfg.otpTemplate, [
      { type: 'body', parameters: [{ type: 'text', text: code }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
    ]);
  }

  sendUpdate(mobile: string, u: { caseNo: string; update: string }): Promise<string | null> {
    if (!this.cfg.updateTemplate) throw new Error('WhatsApp updates are not configured');
    return this.send(mobile, this.cfg.updateTemplate, [
      {
        type: 'body',
        parameters: [
          { type: 'text', text: u.caseNo },
          { type: 'text', text: u.update },
        ],
      },
    ]);
  }

  private async send(mobile: string, template: string, components: Component[]): Promise<string | null> {
    const url = `${this.cfg.apiUrl.replace(/\/$/, '')}/${encodeURIComponent(this.cfg.phoneNumberId)}/messages`;
    const res = await this.fetchFn(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.cfg.accessToken}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        // Cloud API wants the number with country code and no "+"
        to: mobile.replace(/^\+/, ''),
        type: 'template',
        template: { name: template, language: { code: this.cfg.language }, components },
      }),
      signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 8_000),
    });
    const body = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[]; error?: { code?: number } };
    // Meta's error code helps (e.g. 132001 template missing, 190 token expired); its text may hold the number, so it is left out.
    if (!res.ok || !body.messages?.[0]?.id) throw new MessageSendError(`WhatsApp refused the message (HTTP ${res.status}${body.error?.code ? `, code ${body.error.code}` : ''})`, res.status);
    return body.messages[0].id.slice(0, 120);
  }
}
