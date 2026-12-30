import { MessageSendError } from './mobile-sender.js';
import { deliverOtp, type OtpDeliveryDeps, type OtpPayload } from './otp-delivery.js';
import { buildRawEmail, SesEmail } from './ses.email.js';
import { SnsSms } from './sns.sms.js';
import { WhatsAppCloud } from './whatsapp.cloud.js';

const snsCfg = {
  senderId: 'NAAMST',
  entityId: '1101234567890123456',
  otpTemplateId: '1107000000000000001',
  otpText: '{code} is your NaamSaathi login code.',
  updateTemplateId: '1107000000000000002',
  updateText: 'Case {case}: {update}.',
};

describe('SnsSms (AWS SNS)', () => {
  it('sends the code as a transactional SMS with the sender ID and DLT ids', async () => {
    const send = vi.fn(async () => ({ MessageId: 'sns-1' }));
    expect(await new SnsSms(snsCfg, { send } as never).sendOtp('+919876543210', '123456')).toBe('sns-1');
    const input = (send.mock.calls[0] as unknown as [{ input: any }])[0].input;
    expect(input.PhoneNumber).toBe('+919876543210');
    expect(input.Message).toBe('123456 is your NaamSaathi login code.');
    expect(Object.fromEntries(Object.entries(input.MessageAttributes).map(([k, v]) => [k, (v as { StringValue: string }).StringValue]))).toEqual({
      'AWS.SNS.SMS.SMSType': 'Transactional',
      'AWS.SNS.SMS.SenderID': 'NAAMST',
      'AWS.MM.SMS.EntityId': '1101234567890123456',
      'AWS.MM.SMS.TemplateId': '1107000000000000001',
    });
  });

  it('an order update uses its own template', async () => {
    const send = vi.fn(async () => ({ MessageId: 'sns-2' }));
    await new SnsSms(snsCfg, { send } as never).sendUpdate('+919876543210', { caseNo: 'NS-1001', update: 'completed' });
    const input = (send.mock.calls[0] as unknown as [{ input: any }])[0].input;
    expect(input.Message).toBe('Case NS-1001: completed.');
    expect(input.MessageAttributes['AWS.MM.SMS.TemplateId'].StringValue).toBe('1107000000000000002');
  });
});

describe('WhatsAppCloud (Meta)', () => {
  const cfg = { phoneNumberId: '1234567890', accessToken: 'test-token', otpTemplate: 'login_code', updateTemplate: 'order_update', language: 'en', apiUrl: 'https://graph.facebook.com/v26.0' };
  const okFetch = () => vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 }));

  it('login code: authentication template, the code in the body and the copy button', async () => {
    const f = okFetch();
    expect(await new WhatsAppCloud(cfg, f as unknown as typeof fetch).sendOtp('+919876543210', '123456')).toBe('wamid.1');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.facebook.com/v26.0/1234567890/messages');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-token');
    expect(JSON.parse(String(init.body))).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '919876543210',
      type: 'template',
      template: {
        name: 'login_code',
        language: { code: 'en' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: '123456' }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '123456' }] },
        ],
      },
    });
  });

  it('order update: case number and update fill the body', async () => {
    const f = okFetch();
    await new WhatsAppCloud(cfg, f as unknown as typeof fetch).sendUpdate('+919876543210', { caseNo: 'NS-1001', update: 'completed' });
    const body = JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.template.name).toBe('order_update');
    expect(body.template.components).toEqual([{ type: 'body', parameters: [{ type: 'text', text: 'NS-1001' }, { type: 'text', text: 'completed' }] }]);
  });

  it('a refusal gives the status and Meta code only, never the number, code, token or provider text', async () => {
    const f = async () => new Response(JSON.stringify({ error: { code: 131030, message: 'Recipient 919876543210 not in allowed list' } }), { status: 400 });
    const err = await new WhatsAppCloud(cfg, f as unknown as typeof fetch).sendOtp('+919876543210', '123456').catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(MessageSendError);
    expect(String((err as Error).message)).toBe('WhatsApp refused the message (HTTP 400, code 131030)');
  });
});

describe('SesEmail', () => {
  it('sends a UTF-8 email with the code in English and Hindi', async () => {
    const send = vi.fn(async () => ({ MessageId: 'ses-1' }));
    const ref = await new SesEmail('no-reply@naamsaathi.com', { send } as never).sendOtp('admin@naamsaathi.com', '654321');
    expect(ref).toBe('ses-1');
    const input = (send.mock.calls[0] as unknown as [{ input: any }])[0].input;
    expect(input.FromEmailAddress).toBe('no-reply@naamsaathi.com');
    expect(input.Destination.ToAddresses).toEqual(['admin@naamsaathi.com']);
    expect(input.Content.Simple.Body.Text.Data).toContain('654321');
    expect(input.Content.Simple.Body.Text.Data).toContain('नामसाथी');
  });

  it('an email-confirmation code says so (not "login code")', async () => {
    const send = vi.fn(async () => ({ MessageId: 'ses-3' }));
    await new SesEmail('no-reply@naamsaathi.com', { send } as never).sendOtp('new@example.com', '123456', 'EMAIL_VERIFY');
    const input = (send.mock.calls[0] as unknown as [{ input: any }])[0].input;
    expect(input.Content.Simple.Subject.Data).toBe('NaamSaathi: confirm your email (123456)');
    expect(input.Content.Simple.Body.Text.Data).not.toContain('login code');
  });
});

describe('deliverOtp (queue worker)', () => {
  const payload = (p: Partial<OtpPayload>): OtpPayload => ({ channel: 'SMS', to: '+919876543210', code: '111222', expiresAt: Date.now() + 60_000, ...p });
  const deps = (p: OtpPayload, over: Partial<OtpDeliveryDeps> = {}) => {
    const d = {
      decrypt: vi.fn(() => p),
      sms: { sendOtp: vi.fn(async () => 'sms-ref') },
      whatsapp: { sendOtp: vi.fn(async () => 'wa-ref') },
      email: { sendOtp: vi.fn(async () => 'mail-ref') },
      markSent: vi.fn(async () => {}),
      markFailed: vi.fn(async () => {}),
      ...over,
    };
    return d;
  };

  it('WhatsApp refuses or is not set up: the code goes by SMS; without SMS the job fails', async () => {
    const refuse = { sendOtp: vi.fn(async () => { throw new MessageSendError('refused', 400); }) };
    for (const whatsapp of [refuse, null]) {
      const onFallback = vi.fn();
      const d = deps(payload({ channel: 'WHATSAPP' }), { whatsapp, onFallback });
      await deliverOtp({ logId: 'L0', payloadEnc: 'x' }, d);
      expect(d.markSent).toHaveBeenCalledWith('L0', 'sms-ref');
      expect(onFallback.mock.calls).toEqual(whatsapp ? [['refused']] : []);
    }
    const none = deps(payload({ channel: 'WHATSAPP' }), { whatsapp: refuse, sms: null });
    await expect(deliverOtp({ logId: 'L0', payloadEnc: 'x' }, none)).rejects.toThrow('HTTP 400');
  });

  it('sends each channel its own way and marks it sent', async () => {
    const w = deps(payload({ channel: 'WHATSAPP' }));
    await deliverOtp({ logId: 'L1', payloadEnc: 'x' }, w);
    expect(w.markSent).toHaveBeenCalledWith('L1', 'wa-ref');
    expect(w.sms!.sendOtp).not.toHaveBeenCalled();
    const m = deps(payload({ channel: 'SMS' }));
    await deliverOtp({ logId: 'L1', payloadEnc: 'x' }, m);
    expect(m.sms!.sendOtp).toHaveBeenCalledWith('+919876543210', '111222');
    expect(m.whatsapp!.sendOtp).not.toHaveBeenCalled();
    const d = deps(payload({ channel: 'EMAIL', to: 'a@b.com' }));
    await deliverOtp({ logId: 'L2', payloadEnc: 'x' }, d);
    expect(d.email!.sendOtp).toHaveBeenCalledWith('a@b.com', '111222', 'LOGIN');
    const v = deps(payload({ channel: 'EMAIL', to: 'new@b.com', purpose: 'EMAIL_VERIFY' }));
    await deliverOtp({ logId: 'L2b', payloadEnc: 'x' }, v);
    expect(v.email!.sendOtp).toHaveBeenCalledWith('new@b.com', '111222', 'EMAIL_VERIFY');
    expect(d.markSent).toHaveBeenCalledWith('L2', 'mail-ref');
  });

  it('drops a code that expired while waiting, instead of retrying it', async () => {
    const d = deps(payload({ expiresAt: Date.now() - 1 }));
    await deliverOtp({ logId: 'L3', payloadEnc: 'x' }, d);
    expect(d.sms!.sendOtp).not.toHaveBeenCalled();
    expect(d.markFailed).toHaveBeenCalledWith('L3', 'expired before delivery');
  });

  it('records the failure and re-throws so the queue retries', async () => {
    const d = deps(payload({}), { sms: { sendOtp: vi.fn(async () => { throw new MessageSendError('refused (HTTP 500)', 500); }) } });
    await expect(deliverOtp({ logId: 'L4', payloadEnc: 'x' }, d)).rejects.toThrow('HTTP 500');
    expect(d.markFailed).toHaveBeenCalledWith('L4', 'MessageSendError (HTTP 500)'); // the type and status only, never the provider's text
  });
});

describe('which way a login code goes', () => {
  it('WhatsApp first when both are set up, what the customer asked for wins, only a ready channel is used', async () => {
    const { pickOtpChannel } = await import('./notification.service.js');
    const both = { whatsapp: true, sms: true };
    expect(pickOtpChannel(both)).toEqual({ channel: 'WHATSAPP', other: 'SMS' });
    expect(pickOtpChannel(both, 'SMS')).toEqual({ channel: 'SMS', other: 'WHATSAPP' });
    expect(pickOtpChannel({ whatsapp: false, sms: true }, 'WHATSAPP')).toEqual({ channel: 'SMS', other: null });
    expect(pickOtpChannel({ whatsapp: true, sms: false }, 'SMS')).toEqual({ channel: 'WHATSAPP', other: null });
  });
});

describe('order updates', () => {
  it('every SMS update fits the template variable and every update has English and Hindi', async () => {
    const { ORDER_UPDATES } = await import('./order-updates.js');
    for (const [key, m] of Object.entries(ORDER_UPDATES)) {
      expect(m.sms.length, key).toBeLessThanOrEqual(30);
      expect(m.en.length, key).toBeGreaterThan(10);
      expect(m.hi, key).toMatch(/[\u0900-\u097F]/);
    }
  });

  it('email: the customer language first, both languages, only the case number', async () => {
    const { emailFor } = await import('./order-updates.js');
    const hi = emailFor({ caseNo: 'NS-1001', update: 'DRAFT_READY', language: 'HI' });
    expect(hi.subject).toBe('NaamSaathi NS-1001: Your draft is ready');
    expect(hi.text.indexOf('ड्राफ्ट')).toBeLessThan(hi.text.indexOf('Your draft'));
    expect(hi.text).toContain('https://naamsaathi.com/my-orders');
    const en = emailFor({ caseNo: 'NS-1001', update: 'DRAFT_READY', language: 'EN' });
    expect(en.text.indexOf('Your draft')).toBeLessThan(en.text.indexOf('ड्राफ्ट'));
  });

  it('SMS and WhatsApp get the case number and the short update; a failure is retried', async () => {
    const { deliverOrderUpdate } = await import('./order-updates.js');
    const sendUpdate = vi.fn(async () => 'ref-1');
    const markSent = vi.fn(async () => undefined);
    const markFailed = vi.fn(async () => undefined);
    const payload = { channel: 'SMS' as const, to: '+919876543210', caseNo: 'NS-1001', update: 'COMPLETED' as const, language: 'EN' as const };
    const deps = { decrypt: () => payload, sms: { sendUpdate }, whatsapp: null, email: null, attachment: vi.fn(), markSent, markFailed };
    await deliverOrderUpdate({ logId: 'l1', payloadEnc: 'x' }, deps);
    expect(sendUpdate).toHaveBeenCalledWith('+919876543210', { caseNo: 'NS-1001', update: 'completed' });
    expect(markSent).toHaveBeenCalledWith('l1', 'ref-1');

    const wa = vi.fn(async () => 'wa-1');
    await deliverOrderUpdate({ logId: 'l1b', payloadEnc: 'x' }, { ...deps, decrypt: () => ({ ...payload, channel: 'WHATSAPP' as const }), whatsapp: { sendUpdate: wa } });
    expect(markSent).toHaveBeenCalledWith('l1b', 'wa-1');
    expect(sendUpdate).toHaveBeenCalledTimes(1);

    sendUpdate.mockRejectedValueOnce(new Error('SNS down'));
    await expect(deliverOrderUpdate({ logId: 'l2', payloadEnc: 'x' }, deps)).rejects.toThrow('Delivery failed: Error');
    expect(markFailed).toHaveBeenCalledWith('l2', 'Error');
  });

  it('email with an invoice: the PDF is rendered at send time and attached, the text says so', async () => {
    const { deliverOrderUpdate } = await import('./order-updates.js');
    const sendText = vi.fn(async () => 'mail-1');
    const pdf = Buffer.from('%PDF-1.7 invoice');
    const attachment = vi.fn(async () => ({ fileName: 'NS-26-27-000001.pdf', pdf }));
    const payload = { channel: 'EMAIL' as const, to: 'a@b.com', caseNo: 'NS-1001', update: 'PAYMENT_RECEIVED' as const, language: 'EN' as const, attach: { kind: 'INVOICE' as const, id: 'inv-1' } };
    const deps = { decrypt: () => payload, sms: null, whatsapp: null, email: { sendOtp: vi.fn(), sendText }, attachment, markSent: vi.fn(async () => {}), markFailed: vi.fn(async () => {}) };
    await deliverOrderUpdate({ logId: 'l3', payloadEnc: 'x' }, deps);
    expect(attachment).toHaveBeenCalledWith({ kind: 'INVOICE', id: 'inv-1' });
    const [to, , text, files] = sendText.mock.calls[0] as unknown as [string, string, string, { fileName: string; content: Buffer }[]];
    expect(to).toBe('a@b.com');
    expect(text).toContain('GST invoice is attached');
    expect(text).toContain('GST इनवॉइस');
    expect(files).toEqual([{ fileName: 'NS-26-27-000001.pdf', contentType: 'application/pdf', content: pdf }]);

    // the document is gone (e.g. erased): the message still goes, without attachment or the sentence
    attachment.mockResolvedValueOnce(null as never);
    await deliverOrderUpdate({ logId: 'l4', payloadEnc: 'x' }, deps);
    const [, , text2, files2] = sendText.mock.calls[1] as unknown as [string, string, string, unknown[]];
    expect(files2).toEqual([]);
    expect(text2).not.toContain('attached');
  });

  it('refund processed: SMS fits, email mentions the credit note', async () => {
    const { emailFor, ORDER_UPDATES } = await import('./order-updates.js');
    expect(ORDER_UPDATES.REFUND_PROCESSED.sms).toBe('refund processed');
    const m = emailFor({ caseNo: 'NS-1001', update: 'REFUND_PROCESSED', language: 'HI', attach: { kind: 'CREDIT_NOTE', id: 'cn-1' } });
    expect(m.subject).toBe('NaamSaathi NS-1001: Your refund has been processed');
    expect(m.text).toContain('क्रेडिट नोट');
    expect(m.text).toContain('credit note for this refund is attached');
  });
});

describe('raw email with attachment', () => {
  it('builds a MIME message: encoded subject, base64 UTF-8 body, PDF part, no header injection', () => {
    const pdf = Buffer.from('%PDF-1.7\n' + 'x'.repeat(200));
    const raw = buildRawEmail({
      from: 'NaamSaathi <no-reply@naamsaathi.com>',
      to: 'a@b.com\r\nBcc: evil@x.com',
      subject: 'NaamSaathi NS-1001: भुगतान\r\nBcc: evil@x.com',
      text: 'नमस्ते\nHello',
      attachments: [{ fileName: 'NS/26-27/000001 "x".pdf', contentType: 'application/pdf', content: pdf }],
      boundary: 'BOUND',
    }).toString('utf8');
    const [head, body] = [raw.slice(0, raw.indexOf('\r\n\r\n')), raw.slice(raw.indexOf('\r\n\r\n'))];
    expect(head.split('\r\n').filter((l) => /^bcc:/i.test(l))).toEqual([]);
    expect(head).toContain('To: a@b.com Bcc: evil@x.com'); // folded into one To value, which SES rejects
    const subj = head.match(/^Subject: =\?UTF-8\?B\?([^?]+)\?=$/m)![1]!;
    expect(Buffer.from(subj, 'base64').toString('utf8')).toBe('NaamSaathi NS-1001: भुगतान Bcc: evil@x.com');
    expect(head).toContain('Content-Type: multipart/mixed; boundary="BOUND"');
    expect(body).toContain('filename="NS_26-27_000001__x_.pdf"');
    const parts = body.split('--BOUND');
    expect(parts.at(-1)!.trim()).toBe('--');
    const textB64 = parts[1]!.split('\r\n\r\n')[1]!.replace(/\r\n/g, '');
    expect(Buffer.from(textB64, 'base64').toString('utf8')).toBe('नमस्ते\nHello');
    const pdfB64 = parts[2]!.split('\r\n\r\n')[1]!;
    expect(pdfB64.split('\r\n').every((l) => l.length <= 76)).toBe(true);
    expect(Buffer.from(pdfB64.replace(/\r\n/g, ''), 'base64').equals(pdf)).toBe(true);
  });

  it('SesEmail sends raw MIME when there is an attachment', async () => {
    const send = vi.fn(async () => ({ MessageId: 'ses-2' }));
    await new SesEmail('no-reply@naamsaathi.com', { send } as never).sendText('a@b.com', 'Invoice', 'hi', [{ fileName: 'a.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') }]);
    const input = (send.mock.calls[0] as unknown as [{ input: any }])[0].input;
    expect(input.Content.Simple).toBeUndefined();
    expect(Buffer.from(input.Content.Raw.Data).toString('utf8')).toContain('Content-Disposition: attachment; filename="a.pdf"');
  });
});
