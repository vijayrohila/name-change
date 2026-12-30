import { Msg91Sms, SmsSendError } from './msg91.sms.js';
import { deliverOtp, type OtpDeliveryDeps, type OtpPayload } from './otp-delivery.js';
import { buildRawEmail, SesEmail } from './ses.email.js';

const cfg = { authKey: 'test-auth-key', otpTemplateId: 'tmpl-123', otpVar: 'otp', baseUrl: 'https://control.msg91.com' };

describe('Msg91Sms', () => {
  it('posts the DLT template with the code, mobile without +, and the auth key header', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ type: 'success', message: 'req-42' }), { status: 200 }));
    const ref = await new Msg91Sms(cfg, fetchFn as unknown as typeof fetch).sendOtp('+919876543210', '123456');
    expect(ref).toBe('req-42');
    const [url, init] = fetchFn.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('https://control.msg91.com/api/v5/flow');
    expect((init.headers as Record<string, string>).authkey).toBe('test-auth-key');
    expect(JSON.parse(String(init.body))).toEqual({ template_id: 'tmpl-123', short_url: '0', recipients: [{ mobiles: '919876543210', otp: '123456' }] });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('fails on an HTTP error or an error body, without putting the number or code in the message', async () => {
    for (const res of [new Response('{}', { status: 401 }), new Response(JSON.stringify({ type: 'error', message: 'bad' }), { status: 200 })]) {
      const err = await new Msg91Sms(cfg, (async () => res) as unknown as typeof fetch).sendOtp('+919876543210', '123456').catch((e) => e);
      expect(err).toBeInstanceOf(SmsSendError);
      expect(String(err.message)).not.toMatch(/9876543210|123456/);
    }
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
      email: { sendOtp: vi.fn(async () => 'mail-ref') },
      markSent: vi.fn(async () => {}),
      markFailed: vi.fn(async () => {}),
      ...over,
    };
    return d;
  };

  it('sends SMS and WhatsApp requests by SMS, email by email, and marks them sent', async () => {
    for (const channel of ['SMS', 'WHATSAPP'] as const) {
      const d = deps(payload({ channel }));
      await deliverOtp({ logId: 'L1', payloadEnc: 'x' }, d);
      expect(d.sms!.sendOtp).toHaveBeenCalledWith('+919876543210', '111222');
      expect(d.markSent).toHaveBeenCalledWith('L1', 'sms-ref');
    }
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
    const d = deps(payload({}), { sms: { sendOtp: vi.fn(async () => { throw new SmsSendError('MSG91 rejected the request (HTTP 500)', 500); }) } });
    await expect(deliverOtp({ logId: 'L4', payloadEnc: 'x' }, d)).rejects.toThrow('HTTP 500');
    expect(d.markFailed).toHaveBeenCalledWith('L4', 'SmsSendError (HTTP 500)'); // the type and status only, never the provider's text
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

  it('SMS goes through the DLT template with case and update; a failure is retried', async () => {
    const { deliverOrderUpdate } = await import('./order-updates.js');
    const sendTemplate = vi.fn(async () => 'ref-1');
    const markSent = vi.fn(async () => undefined);
    const markFailed = vi.fn(async () => undefined);
    const payload = { channel: 'SMS' as const, to: '+919876543210', caseNo: 'NS-1001', update: 'COMPLETED' as const, language: 'EN' as const };
    const deps = { decrypt: () => payload, sms: { sendOtp: vi.fn(), sendTemplate }, smsTemplateId: 'tmpl-upd', email: null, attachment: vi.fn(), markSent, markFailed };
    await deliverOrderUpdate({ logId: 'l1', payloadEnc: 'x' }, deps);
    expect(sendTemplate).toHaveBeenCalledWith('+919876543210', 'tmpl-upd', { case: 'NS-1001', update: 'completed' });
    expect(markSent).toHaveBeenCalledWith('l1', 'ref-1');

    sendTemplate.mockRejectedValueOnce(new Error('MSG91 down'));
    await expect(deliverOrderUpdate({ logId: 'l2', payloadEnc: 'x' }, deps)).rejects.toThrow('Delivery failed: Error');
    expect(markFailed).toHaveBeenCalledWith('l2', 'Error');
  });

  it('email with an invoice: the PDF is rendered at send time and attached, the text says so', async () => {
    const { deliverOrderUpdate } = await import('./order-updates.js');
    const sendText = vi.fn(async () => 'mail-1');
    const pdf = Buffer.from('%PDF-1.7 invoice');
    const attachment = vi.fn(async () => ({ fileName: 'NS-26-27-000001.pdf', pdf }));
    const payload = { channel: 'EMAIL' as const, to: 'a@b.com', caseNo: 'NS-1001', update: 'PAYMENT_RECEIVED' as const, language: 'EN' as const, attach: { kind: 'INVOICE' as const, id: 'inv-1' } };
    const deps = { decrypt: () => payload, sms: null, smsTemplateId: null, email: { sendOtp: vi.fn(), sendText }, attachment, markSent: vi.fn(async () => {}), markFailed: vi.fn(async () => {}) };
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
