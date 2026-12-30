import { loadEnv } from './env.js';

const base = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/x',
  WEB_URL: 'http://localhost:3000',
  ADMIN_URL: 'http://localhost:3001',
  LAWYER_URL: 'http://localhost:3002',
  DATA_KEY_B64: Buffer.alloc(32, 1).toString('base64'),
  BLIND_INDEX_KEY_B64: Buffer.alloc(32, 2).toString('base64'),
  JWT_ACCESS_SECRET: 'x'.repeat(48),
};
const sms = { SNS_SENDER_ID: 'NAAMST', SNS_DLT_ENTITY_ID: '1101234567890123456', SNS_OTP_TEMPLATE_ID: '1107000000000000001' };
const wa = { WHATSAPP_PHONE_NUMBER_ID: '1234567890', WHATSAPP_ACCESS_TOKEN: 'token-token-token-token', WHATSAPP_OTP_TEMPLATE: 'login_code' };

describe('messaging settings', () => {
  it('empty lines mean "off"; the default texts carry their placeholders', () => {
    const e = loadEnv({ ...base, SNS_SENDER_ID: '', SNS_OTP_TEXT: '', WHATSAPP_ACCESS_TOKEN: '' });
    expect([e.SNS_SENDER_ID, e.WHATSAPP_ACCESS_TOKEN]).toEqual([undefined, undefined]);
    expect(e.SNS_OTP_TEXT).toContain('{code}');
  });

  it('accepts a full SMS and WhatsApp setup', () => {
    expect(loadEnv({ ...base, ...sms, ...wa }).WHATSAPP_OTP_TEMPLATE).toBe('login_code');
  });

  it('a half-filled setup says which setting is missing', () => {
    expect(() => loadEnv({ ...base, SNS_SENDER_ID: 'NAAMST' })).toThrow(/SNS_DLT_ENTITY_ID/);
    expect(() => loadEnv({ ...base, ...wa, WHATSAPP_PHONE_NUMBER_ID: '' })).toThrow(/WHATSAPP_PHONE_NUMBER_ID/);
    expect(() => loadEnv({ ...base, ...wa, WHATSAPP_OTP_TEMPLATE: '' })).toThrow(/WHATSAPP_OTP_TEMPLATE/);
    expect(() => loadEnv({ ...base, ...sms, SNS_OTP_TEXT: 'no code here' })).toThrow(/SNS_OTP_TEXT/);
  });
});
