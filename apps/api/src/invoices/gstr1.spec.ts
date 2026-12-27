import { buildGstr1, gstDate, gstr1Csv, periodRange, posLabel, rupees, type Gstr1CreditNote, type Gstr1Invoice } from './gstr1.js';

const SELLER = '07'; // Delhi
let seq = 0;
const inv = (pos: string, taxable: number, over: Partial<Gstr1Invoice> = {}): Gstr1Invoice => {
  const tax = Math.round(taxable * 0.18);
  const intra = pos === SELLER;
  seq += 1;
  return {
    invoiceNo: `NS/26-27/${String(seq).padStart(6, '0')}`,
    financialYear: '2026-27',
    seq,
    issuedAt: new Date('2026-12-10T06:00:00Z'),
    placeOfSupply: pos,
    taxablePaise: taxable,
    cgstPaise: intra ? tax / 2 : 0,
    sgstPaise: intra ? tax / 2 : 0,
    igstPaise: intra ? 0 : tax,
    totalPaise: taxable + tax,
    ratePct: 18,
    sac: '9982',
    ...over,
  };
};
const cn = (of: Gstr1Invoice, taxable: number, n: number): Gstr1CreditNote => {
  const tax = Math.round(taxable * 0.18);
  const intra = of.placeOfSupply === SELLER;
  return {
    creditNoteNo: `CN/26-27/${String(n).padStart(6, '0')}`,
    financialYear: '2026-27',
    seq: n,
    issuedAt: new Date('2026-12-20T06:00:00Z'),
    taxablePaise: taxable,
    cgstPaise: intra ? tax / 2 : 0,
    sgstPaise: intra ? tax / 2 : 0,
    igstPaise: intra ? 0 : tax,
    totalPaise: taxable + tax,
    invoice: of,
  };
};

describe('GSTR-1', () => {
  it('small invoices go to B2CS by place of supply and rate, net of their credit notes', () => {
    const a = inv('07', 699_900);
    const b = inv('07', 399_900);
    const c = inv('27', 949_900);
    const r = buildGstr1([a, b, c], [cn(a, 100_000, 1)], SELLER);
    expect(r.b2cs).toEqual([
      { placeOfSupply: '07', ratePct: 18, taxablePaise: 699_900 + 399_900 - 100_000, cgstPaise: 62_991 + 35_991 - 9_000, sgstPaise: 62_991 + 35_991 - 9_000, igstPaise: 0 },
      { placeOfSupply: '27', ratePct: 18, taxablePaise: 949_900, cgstPaise: 0, sgstPaise: 0, igstPaise: 170_982 },
    ]);
    expect(r.b2cl).toEqual([]);
    expect(r.cdnur).toEqual([]);
  });

  it('inter-state above ₹1 lakh is B2CL; its credit note is CDNUR; same-state above the limit stays B2CS', () => {
    const big = inv('29', 10_000_000); // ₹1,00,000 taxable → ₹1,18,000 invoice, Karnataka
    const bigLocal = inv('07', 10_000_000);
    const atLimit = inv('29', 8_474_576); // total exactly ₹1,00,000: not above the limit
    const r = buildGstr1([big, bigLocal, atLimit], [cn(big, 1_000_000, 2)], SELLER);
    expect(r.b2cl.map((x) => x.invoiceNo)).toEqual([big.invoiceNo]);
    expect(r.b2cl[0]).toMatchObject({ invoiceValuePaise: 11_800_000, placeOfSupply: '29', taxablePaise: 10_000_000 });
    expect(r.cdnur).toEqual([expect.objectContaining({ noteNo: 'CN/26-27/000002', placeOfSupply: '29', taxablePaise: 1_000_000, noteValuePaise: 1_180_000, againstInvoiceNo: big.invoiceNo })]);
    expect(r.b2cs.map((x) => [x.placeOfSupply, x.taxablePaise])).toEqual([['07', 10_000_000], ['29', 8_474_576]]);
  });

  it('HSN summary is net of every credit note; summary totals add up', () => {
    const a = inv('07', 699_900);
    const big = inv('29', 10_000_000);
    const r = buildGstr1([a, big], [cn(a, 699_900, 3), cn(big, 1_000_000, 4)], SELLER);
    expect(r.hsn).toEqual([
      { sac: '9982', ratePct: 18, taxablePaise: 9_000_000, cgstPaise: 0, sgstPaise: 0, igstPaise: 1_620_000, totalValuePaise: 10_620_000 },
    ]);
    expect(r.summary.net.taxablePaise).toBe(9_000_000);
    expect(r.summary.invoiced.totalPaise - r.summary.credited.totalPaise).toBe(10_620_000);
    expect(r.b2cs).toEqual([]); // fully credited Delhi invoice leaves no B2CS line
  });

  it('documents issued: one range per series and financial year', () => {
    const march = inv('07', 1000, { financialYear: '2025-26', seq: 41, invoiceNo: 'NS/25-26/000041' });
    const april1 = inv('07', 1000, { financialYear: '2026-27', seq: 1, invoiceNo: 'NS/26-27/000001' });
    const april2 = inv('07', 1000, { financialYear: '2026-27', seq: 2, invoiceNo: 'NS/26-27/000002' });
    const r = buildGstr1([april2, march, april1], [cn(april1, 500, 1)], SELLER);
    expect(r.docs).toEqual([
      { nature: 'Invoices for outward supply', from: 'NS/25-26/000041', to: 'NS/25-26/000041', total: 1, cancelled: 0 },
      { nature: 'Invoices for outward supply', from: 'NS/26-27/000001', to: 'NS/26-27/000002', total: 2, cancelled: 0 },
      { nature: 'Credit Note', from: 'CN/26-27/000001', to: 'CN/26-27/000001', total: 1, cancelled: 0 },
    ]);
  });

  it('CSV in the Offline Tool layout: place "07-Delhi", dates "05-Dec-2026", rupees with 2 decimals', () => {
    const a = inv('07', 699_900);
    const big = inv('29', 10_000_000, { issuedAt: new Date('2026-12-04T20:00:00Z') }); // 5 Dec in India
    const r = buildGstr1([a, big], [cn(a, 100_000, 9)], SELLER);
    expect(gstr1Csv(r, 'b2cs')).toBe('Type,Place Of Supply,Rate,Applicable % of Tax Rate,Taxable Value,Cess Amount,E-Commerce GSTIN\r\nOE,07-Delhi,18,,5999.00,,\r\n');
    expect(gstr1Csv(r, 'b2cl').split('\r\n')[1]).toBe(`${big.invoiceNo},05-Dec-2026,118000.00,29-Karnataka,,18,100000.00,,`);
    expect(gstr1Csv(r, 'hsn').split('\r\n')[1]).toBe('9982,Legal and accounting services,NA,0,125078.82,105999.00,18000.00,539.91,539.91,,18');
    expect(gstr1Csv(r, 'docs')).toContain('Credit Note,CN/26-27/000009,CN/26-27/000009,1,0');
    expect(gstr1Csv(buildGstr1([], [], SELLER), 'cdnur')).toBe('UR Type,Note Number,Note Type,Place Of Supply,Note Date,Note Value,Applicable % of Tax Rate,Rate,Taxable Value,Cess Amount\r\n');
  });

  it('helpers: state labels, dates in India time, paise to rupees', () => {
    expect(posLabel('27')).toBe('27-Maharashtra');
    expect(posLabel('26')).toBe('26-Dadra and Nagar Haveli and Daman and Diu');
    expect(gstDate(new Date('2026-12-31T18:30:00Z'))).toBe('01-Jan-2027');
    expect([rupees(0), rupees(5), rupees(-5), rupees(123_456)]).toEqual(['0.00', '0.05', '-0.05', '1234.56']);
  });

  it('periods: whole months in India time, at most a quarter', () => {
    const m = periodRange('2026-12', '2026-12');
    expect(m.start.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(m.end.toISOString()).toBe('2026-12-31T18:30:00.000Z');
    const q = periodRange('2026-10', '2026-12');
    expect(q.months).toBe(3);
    expect(periodRange('2026-12', '2027-01').end.toISOString()).toBe('2027-01-31T18:30:00.000Z');
    expect(() => periodRange('2026-10', '2027-01')).toThrow();
    expect(() => periodRange('2026-12', '2026-11')).toThrow();
    expect(() => periodRange('2026-13', '2026-13')).toThrow();
  });
});
