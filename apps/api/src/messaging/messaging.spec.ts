import { Msg91Sms, SmsSendError } from './msg91.sms.js';
import { deliverOtp, type OtpDeliveryDeps, type OtpPayload } from './otp-delivery.js';
import { SesEmail } from './ses.email.js';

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
    expect(d.email!.sendOtp).toHaveBeenCalledWith('a@b.com', '111222');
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
    expect(d.markFailed).toHaveBeenCalledWith('L4', 'SmsSendError: MSG91 rejected the request (HTTP 500)');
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
    const deps = { decrypt: () => payload, sms: { sendOtp: vi.fn(), sendTemplate }, smsTemplateId: 'tmpl-upd', email: null, markSent, markFailed };
    await deliverOrderUpdate({ logId: 'l1', payloadEnc: 'x' }, deps);
    expect(sendTemplate).toHaveBeenCalledWith('+919876543210', 'tmpl-upd', { case: 'NS-1001', update: 'completed' });
    expect(markSent).toHaveBeenCalledWith('l1', 'ref-1');

    sendTemplate.mockRejectedValueOnce(new Error('MSG91 down'));
    await expect(deliverOrderUpdate({ logId: 'l2', payloadEnc: 'x' }, deps)).rejects.toThrow('MSG91 down');
    expect(markFailed).toHaveBeenCalledWith('l2', 'Error: MSG91 down');
  });
});
