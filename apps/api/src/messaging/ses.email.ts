import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';

export interface EmailSender {
  sendOtp(email: string, code: string): Promise<string | null>;
  /** Plain-text UTF-8 email (English + Hindi in one message). */
  sendText(email: string, subject: string, text: string): Promise<string | null>;
}

/** AWS SES v2 (Mumbai). Credentials: the server's IAM role, or the standard AWS_* variables. */
export class SesEmail implements EmailSender {
  constructor(
    private readonly from: string,
    private readonly client: Pick<SESv2Client, 'send'>,
  ) {}

  static create(from: string, region: string): SesEmail {
    return new SesEmail(from, new SESv2Client({ region, maxAttempts: 2 }));
  }

  async sendOtp(email: string, code: string): Promise<string | null> {
    const text = [
      `Your NaamSaathi login code is ${code}.`,
      'It expires in 5 minutes. Do not share it with anyone; NaamSaathi staff will never ask for it.',
      '',
      `आपका नामसाथी लॉगिन कोड ${code} है। यह 5 मिनट में समाप्त हो जाएगा। इसे किसी के साथ साझा न करें।`,
    ].join('\n');
    return this.sendText(email, `NaamSaathi login code: ${code}`, text);
  }

  async sendText(email: string, subject: string, text: string): Promise<string | null> {
    const out = await this.client.send(
      new SendEmailCommand({
        FromEmailAddress: this.from,
        Destination: { ToAddresses: [email] },
        Content: {
          Simple: {
            Subject: { Data: subject, Charset: 'UTF-8' },
            Body: { Text: { Data: text, Charset: 'UTF-8' } },
          },
        },
      }),
    );
    return out.MessageId ?? null;
  }
}
