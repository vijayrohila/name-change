import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import type { MobileSender } from './mobile-sender.js';

export interface SnsSmsConfig {
  /** DLT header (sender ID), e.g. NAAMST */
  senderId: string;
  /** DLT principal entity ID */
  entityId: string;
  otpTemplateId: string;
  /** must match the DLT template word for word; {code} where the template has {#var#} */
  otpText: string;
  /** null: no SMS order updates */
  updateTemplateId: string | null;
  /** {case} and {update} where the template has {#var#} */
  updateText: string;
}

/** Fills {name} placeholders. Values are ours (a code, a case number, a fixed phrase): no user text. */
export const fillTemplate = (text: string, vars: Record<string, string>): string => text.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

/**
 * SMS through AWS SNS (Mumbai), transactional route. India needs the DLT entity and template IDs
 * on every message (SNS passes them on as AWS.MM.SMS.EntityId / TemplateId); an SMS whose text does
 * not match its approved template is dropped by the operator.
 * Credentials: the AWS_* keys in .env, the same ones S3 and SES use (Lightsail has no IAM roles).
 */
export class SnsSms implements MobileSender {
  constructor(
    private readonly cfg: SnsSmsConfig,
    private readonly client: Pick<SNSClient, 'send'>,
  ) {}

  static create(cfg: SnsSmsConfig, region: string): SnsSms {
    return new SnsSms(cfg, new SNSClient({ region, maxAttempts: 2, requestHandler: { connectionTimeout: 3_000, requestTimeout: 10_000 } }));
  }

  sendOtp(mobile: string, code: string): Promise<string | null> {
    return this.publish(mobile, this.cfg.otpTemplateId, fillTemplate(this.cfg.otpText, { code }));
  }

  sendUpdate(mobile: string, u: { caseNo: string; update: string }): Promise<string | null> {
    if (!this.cfg.updateTemplateId) throw new Error('SMS updates are not configured');
    return this.publish(mobile, this.cfg.updateTemplateId, fillTemplate(this.cfg.updateText, { case: u.caseNo, update: u.update }));
  }

  private async publish(mobile: string, templateId: string, message: string): Promise<string | null> {
    const attr = (v: string) => ({ DataType: 'String', StringValue: v });
    const out = await this.client.send(
      new PublishCommand({
        PhoneNumber: mobile,
        Message: message,
        MessageAttributes: {
          'AWS.SNS.SMS.SMSType': attr('Transactional'),
          'AWS.SNS.SMS.SenderID': attr(this.cfg.senderId),
          'AWS.MM.SMS.EntityId': attr(this.cfg.entityId),
          'AWS.MM.SMS.TemplateId': attr(templateId),
        },
      }),
    );
    return out.MessageId ?? null;
  }
}
