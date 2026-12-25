import { loadEnv } from '../config/env.js';
import { financialYear, GST_STATE_CODES, invoiceAmounts, invoiceNumber, placeOfSupply } from './gst.js';
import { amountInWords } from './invoices.service.js';
import { INDIAN_STATES } from '@naamsaathi/shared';

describe('financial year (India time)', () => {
  it('turns over at midnight IST on 1 April', () => {
    expect(financialYear(new Date('2027-03-31T18:29:59Z'))).toBe('2026-27'); // 23:59:59 IST, 31 March
    expect(financialYear(new Date('2027-03-31T18:30:00Z'))).toBe('2027-28'); // 00:00 IST, 1 April
    expect(financialYear(new Date('2026-12-25T10:00:00Z'))).toBe('2026-27');
    expect(financialYear(new Date('2099-06-01T00:00:00Z'))).toBe('2099-00');
  });

  it('numbers are 15 characters, consecutive and padded', () => {
    expect(invoiceNumber('2026-27', 1)).toBe('NS/26-27/000001');
    expect(invoiceNumber('2026-27', 123456)).toHaveLength(15);
    expect(() => invoiceNumber('2026-27', 0)).toThrow();
  });
});

describe('GST state codes and place of supply', () => {
  it('every Indian state on the site has a GST code', () => {
    for (const [code] of INDIAN_STATES) if (code !== 'NRI') expect(GST_STATE_CODES[code], code).toMatch(/^\d{2}$/);
    expect(GST_STATE_CODES['DL']).toBe('07');
    expect(GST_STATE_CODES['MH']).toBe('27');
  });

  it('the customer state; an NRI is billed at our state', () => {
    expect(placeOfSupply('MH', 'DL')).toBe('27');
    expect(placeOfSupply('NRI', 'DL')).toBe('07');
  });
});

describe('invoice amounts (integer paise)', () => {
  const order = { totalPaise: 825_882, gstPaise: 125_982, govtFeePaise: null };

  it('same state: CGST + SGST, half each', () => {
    expect(invoiceAmounts({ amountPaise: 825_882, order, intraState: true })).toEqual({
      taxablePaise: 699_900, cgstPaise: 62_991, sgstPaise: 62_991, igstPaise: 0, reimbursementPaise: 0, totalPaise: 825_882,
    });
  });

  it('another state: IGST', () => {
    expect(invoiceAmounts({ amountPaise: 825_882, order, intraState: false })).toMatchObject({ cgstPaise: 0, sgstPaise: 0, igstPaise: 125_982 });
  });

  it('an advance and its balance add up to the order exactly', () => {
    const advance = Math.ceil(order.totalPaise / 2);
    const a = invoiceAmounts({ amountPaise: advance, order, intraState: true });
    const b = invoiceAmounts({ amountPaise: order.totalPaise - advance, order, intraState: true });
    for (const x of [a, b]) expect(x.taxablePaise + x.cgstPaise + x.sgstPaise + x.igstPaise + x.reimbursementPaise).toBe(x.totalPaise);
    expect(a.taxablePaise + b.taxablePaise).toBeGreaterThanOrEqual(699_899);
    expect(a.cgstPaise + a.sgstPaise + b.cgstPaise + b.sgstPaise).toBeLessThanOrEqual(125_983);
  });

  it('stamp value is a pure-agent reimbursement, outside the taxable value', () => {
    const r = invoiceAmounts({ amountPaise: 55_164, order: { totalPaise: 55_164, gstPaise: 5_364, govtFeePaise: 20_000 }, intraState: false });
    expect(r).toEqual({ taxablePaise: 29_800, cgstPaise: 0, sgstPaise: 0, igstPaise: 5_364, reimbursementPaise: 20_000, totalPaise: 55_164 });
  });

  it('refuses a payment bigger than the order', () => {
    expect(() => invoiceAmounts({ amountPaise: 900_000, order, intraState: true })).toThrow();
  });
});

describe('amount in words (Indian numbering)', () => {
  it.each([
    [825_882, 'Eight Thousand Two Hundred Fifty-Eight Rupees and Eighty-Two Paise Only'],
    [10_000_000, 'One Lakh Rupees Only'],
    [123_456_789_00, 'Twelve Crore Thirty-Four Lakh Fifty-Six Thousand Seven Hundred Eighty-Nine Rupees Only'],
    [100, 'One Rupee Only'],
    [201, 'Two Rupees and One Paisa Only'],
  ])('%i paise', (paise, text) => expect(amountInWords(paise)).toBe(text));
});

describe('seller settings', () => {
  const base = {
    NODE_ENV: 'development', WEB_URL: 'http://a.test', ADMIN_URL: 'http://b.test', LAWYER_URL: 'http://c.test', DATABASE_URL: 'postgresql://x',
    DATA_KEY_B64: Buffer.alloc(32, 1).toString('base64'), BLIND_INDEX_KEY_B64: Buffer.alloc(32, 2).toString('base64'), JWT_ACCESS_SECRET: 'x'.repeat(32),
  };
  it('the GSTIN must be valid and belong to the seller state', () => {
    expect(() => loadEnv({ ...base, SELLER_GSTIN: '07ABCDE1234F1Z5', SELLER_STATE_CODE: 'DL' })).not.toThrow();
    expect(() => loadEnv({ ...base, SELLER_GSTIN: '07ABCDE1234F1Z5', SELLER_STATE_CODE: 'MH' })).toThrow(/SELLER_STATE_CODE/);
    expect(() => loadEnv({ ...base, SELLER_GSTIN: 'NOT-A-GSTIN' })).toThrow(/SELLER_GSTIN/);
  });
});

describe('credit notes', () => {
  it('their own series: CN/26-27/000001', async () => {
    const { creditNoteNumber } = await import('./gst.js');
    expect(creditNoteNumber('2026-27', 1)).toBe('CN/26-27/000001');
  });

  it('a full refund takes back every part of the invoice', async () => {
    const { creditNoteAmounts } = await import('./gst.js');
    const inv = invoiceAmounts({ amountPaise: 55_164, order: { totalPaise: 55_164, gstPaise: 5_364, govtFeePaise: 20_000 }, intraState: false });
    expect(creditNoteAmounts(55_164, inv)).toEqual(inv);
  });

  it('part refunds always add up to the invoice exactly, to the paisa', async () => {
    const { creditNoteAmounts, ZERO } = await import('./gst.js');
    const inv = invoiceAmounts({ amountPaise: 825_882, order: { totalPaise: 825_882, gstPaise: 125_982, govtFeePaise: null }, intraState: true });
    let credited = { ...ZERO };
    for (const r of [275_294, 275_294, 275_294]) {
      const cn = creditNoteAmounts(r, inv, credited);
      expect(cn.taxablePaise + cn.cgstPaise + cn.sgstPaise + cn.igstPaise + cn.reimbursementPaise).toBe(r);
      expect(cn.igstPaise).toBe(0);
      credited = Object.fromEntries(Object.keys(credited).map((k) => [k, credited[k as keyof typeof credited] + cn[k as keyof typeof cn]])) as typeof credited;
    }
    expect(credited).toEqual(inv);
  });

  it('never more than what is left on the invoice', async () => {
    const { creditNoteAmounts } = await import('./gst.js');
    const inv = invoiceAmounts({ amountPaise: 10_000, order: { totalPaise: 10_000, gstPaise: 1_525, govtFeePaise: null }, intraState: true });
    expect(() => creditNoteAmounts(6_000, inv, { ...inv, totalPaise: 5_000 })).toThrow();
  });
});
