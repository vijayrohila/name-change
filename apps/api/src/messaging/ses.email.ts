import { randomBytes } from 'node:crypto';
import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';

export interface EmailAttachment {
  fileName: string;
  contentType: 'application/pdf';
  content: Buffer;
}

export interface EmailSender {
  sendOtp(email: string, code: string, purpose?: 'LOGIN' | 'EMAIL_VERIFY'): Promise<string | null>;
  /** Plain-text UTF-8 email (English + Hindi in one message), optionally with PDF attachments. */
  sendText(email: string, subject: string, text: string, attachments?: EmailAttachment[]): Promise<string | null>;
}

/** No CR/LF in a header value: nothing can be added to the message headers. */
const oneLine = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();
const wrap76 = (b64: string) => b64.replace(/.{1,76}/g, '$&\r\n');
const encodedWord = (v: string) => `=?UTF-8?B?${Buffer.from(oneLine(v), 'utf8').toString('base64')}?=`;
const safeFileName = (n: string) => n.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'document.pdf';

/** A multipart/mixed MIME message: UTF-8 text body (base64) plus attachments. */
export function buildRawEmail(m: { from: string; to: string; subject: string; text: string; attachments: EmailAttachment[]; boundary?: string }): Buffer {
  const b = m.boundary ?? `ns-${randomBytes(12).toString('hex')}`;
  const lines = [
    `From: ${oneLine(m.from)}`,
    `To: ${oneLine(m.to)}`,
    `Subject: ${encodedWord(m.subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${b}"`,
    '',
    `--${b}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(Buffer.from(m.text, 'utf8').toString('base64')),
  ];
  for (const a of m.attachments) {
    const name = safeFileName(a.fileName);
    lines.push(
      `--${b}`,
      `Content-Type: ${a.contentType}; name="${name}"`,
      `Content-Disposition: attachment; filename="${name}"`,
      'Content-Transfer-Encoding: base64',
      '',
      wrap76(a.content.toString('base64')),
    );
  }
  lines.push(`--${b}--`, '');
  return Buffer.from(lines.join('\r\n'), 'utf8');
}

/** AWS SES v2 (Mumbai). Credentials: the app IAM user's AWS_* variables (Lightsail has no IAM roles). */
export class SesEmail implements EmailSender {
  constructor(
    private readonly from: string,
    private readonly client: Pick<SESv2Client, 'send'>,
  ) {}

  static create(from: string, region: string): SesEmail {
    return new SesEmail(from, new SESv2Client({ region, maxAttempts: 2 }));
  }

  async sendOtp(email: string, code: string, purpose: 'LOGIN' | 'EMAIL_VERIFY' = 'LOGIN'): Promise<string | null> {
    if (purpose === 'EMAIL_VERIFY') {
      const text = [
        `Your code to confirm this email address for NaamSaathi is ${code}.`,
        'It expires in 5 minutes. If you did not add this address, ignore this email.',
        '',
        `नामसाथी के लिए यह ईमेल पता पक्का करने का आपका कोड ${code} है। यह 5 मिनट में समाप्त हो जाएगा। अगर यह पता आपने नहीं जोड़ा, तो इस ईमेल को अनदेखा करें।`,
      ].join('\n');
      return this.sendText(email, `NaamSaathi: confirm your email (${code})`, text);
    }
    const text = [
      `Your NaamSaathi login code is ${code}.`,
      'It expires in 5 minutes. Do not share it with anyone; NaamSaathi staff will never ask for it.',
      '',
      `आपका नामसाथी लॉगिन कोड ${code} है। यह 5 मिनट में समाप्त हो जाएगा। इसे किसी के साथ साझा न करें।`,
    ].join('\n');
    return this.sendText(email, `NaamSaathi login code: ${code}`, text);
  }

  async sendText(email: string, subject: string, text: string, attachments: EmailAttachment[] = []): Promise<string | null> {
    if (attachments.length) {
      const raw = buildRawEmail({ from: this.from, to: email, subject, text, attachments });
      const out = await this.client.send(new SendEmailCommand({ FromEmailAddress: this.from, Destination: { ToAddresses: [email] }, Content: { Raw: { Data: raw } } }));
      return out.MessageId ?? null;
    }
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
