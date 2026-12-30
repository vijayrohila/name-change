import { INDIAN_STATES } from '@naamsaathi/shared';
import { GST_STATE_CODES } from './gst.js';

/**
 * GSTR-1 data for the chartered accountant, built from our invoices and credit notes.
 * Pure functions over integer paise; the CSV files follow the GST Offline Tool's section
 * templates (b2cs, b2cl, cdnur, hsn, docs) so they can be imported there.
 *
 * Our buyers are individuals without a GSTIN, so there is no B2B section:
 *  - B2CL (Table 5): an inter-state invoice above ₹1,00,000 (the limit since 1 August 2024).
 *  - B2CS (Table 7): everything else, one line per place of supply and rate, net of the credit
 *    notes issued in the period against such invoices.
 *  - CDNUR (Table 9B): credit notes against B2CL invoices.
 *  - HSN/SAC summary (Table 12): net of all credit notes.
 *  - Documents issued (Table 13): invoice and credit-note number ranges.
 * Pure-agent reimbursements are not a supply by us and stay out of every value here.
 * The CA must confirm the treatment (and the template version) before filing.
 */

export const B2CL_LIMIT_PAISE = 1_00_000_00;

export interface Gstr1Invoice {
  invoiceNo: string;
  financialYear: string;
  seq: number;
  issuedAt: Date;
  placeOfSupply: string; // two-digit GST state code
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  ratePct: number;
  sac: string;
}

export interface Gstr1CreditNote {
  creditNoteNo: string;
  financialYear: string;
  seq: number;
  issuedAt: Date;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  /** the invoice it reduces (may be from an earlier period) */
  invoice: Pick<Gstr1Invoice, 'invoiceNo' | 'issuedAt' | 'placeOfSupply' | 'totalPaise' | 'ratePct' | 'sac'>;
}

interface Tax {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
}

export interface Gstr1Report {
  b2cs: ({ placeOfSupply: string; ratePct: number } & Tax)[];
  b2cl: { invoiceNo: string; issuedAt: Date; invoiceValuePaise: number; placeOfSupply: string; ratePct: number; taxablePaise: number }[];
  cdnur: { noteNo: string; issuedAt: Date; noteValuePaise: number; placeOfSupply: string; ratePct: number; taxablePaise: number; againstInvoiceNo: string }[];
  hsn: ({ sac: string; ratePct: number; totalValuePaise: number } & Tax)[];
  docs: { nature: 'Invoices for outward supply' | 'Credit Note'; from: string; to: string; total: number; cancelled: number }[];
  summary: {
    invoices: number;
    creditNotes: number;
    invoiced: Tax & { totalPaise: number };
    credited: Tax & { totalPaise: number };
    net: Tax;
  };
}

const zero = (): Tax => ({ taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 });
const add = (t: Tax, x: Tax, sign = 1) => {
  t.taxablePaise += sign * x.taxablePaise;
  t.cgstPaise += sign * x.cgstPaise;
  t.sgstPaise += sign * x.sgstPaise;
  t.igstPaise += sign * x.igstPaise;
};

/** B2CL: inter-state (not our state) and above the limit. */
export const isB2cl = (inv: Pick<Gstr1Invoice, 'placeOfSupply' | 'totalPaise'>, sellerGstCode: string) =>
  inv.placeOfSupply !== sellerGstCode && inv.totalPaise > B2CL_LIMIT_PAISE;

export function buildGstr1(invoices: Gstr1Invoice[], creditNotes: Gstr1CreditNote[], sellerGstCode: string): Gstr1Report {
  const b2cs = new Map<string, { placeOfSupply: string; ratePct: number } & Tax>();
  const hsn = new Map<string, { sac: string; ratePct: number } & Tax>();
  const b2csRow = (pos: string, rate: number) => {
    const k = `${pos}|${rate}`;
    if (!b2cs.has(k)) b2cs.set(k, { placeOfSupply: pos, ratePct: rate, ...zero() });
    return b2cs.get(k)!;
  };
  const hsnRow = (sac: string, rate: number) => {
    const k = `${sac}|${rate}`;
    if (!hsn.has(k)) hsn.set(k, { sac, ratePct: rate, ...zero() });
    return hsn.get(k)!;
  };

  const r: Gstr1Report = { b2cs: [], b2cl: [], cdnur: [], hsn: [], docs: [], summary: { invoices: invoices.length, creditNotes: creditNotes.length, invoiced: { ...zero(), totalPaise: 0 }, credited: { ...zero(), totalPaise: 0 }, net: zero() } };

  for (const inv of invoices) {
    if (isB2cl(inv, sellerGstCode)) {
      r.b2cl.push({ invoiceNo: inv.invoiceNo, issuedAt: inv.issuedAt, invoiceValuePaise: inv.totalPaise, placeOfSupply: inv.placeOfSupply, ratePct: inv.ratePct, taxablePaise: inv.taxablePaise });
    } else {
      add(b2csRow(inv.placeOfSupply, inv.ratePct), inv);
    }
    add(hsnRow(inv.sac, inv.ratePct), inv);
    add(r.summary.invoiced, inv);
    r.summary.invoiced.totalPaise += inv.totalPaise;
  }

  for (const cn of creditNotes) {
    const inv = cn.invoice;
    if (isB2cl(inv, sellerGstCode)) {
      r.cdnur.push({ noteNo: cn.creditNoteNo, issuedAt: cn.issuedAt, noteValuePaise: cn.totalPaise, placeOfSupply: inv.placeOfSupply, ratePct: inv.ratePct, taxablePaise: cn.taxablePaise, againstInvoiceNo: inv.invoiceNo });
    } else {
      add(b2csRow(inv.placeOfSupply, inv.ratePct), cn, -1);
    }
    add(hsnRow(inv.sac, inv.ratePct), cn, -1);
    add(r.summary.credited, cn);
    r.summary.credited.totalPaise += cn.totalPaise;
  }

  const byPosRate = (a: { placeOfSupply: string; ratePct: number }, b: { placeOfSupply: string; ratePct: number }) => a.placeOfSupply.localeCompare(b.placeOfSupply) || a.ratePct - b.ratePct;
  r.b2cs = [...b2cs.values()].filter((x) => x.taxablePaise || x.cgstPaise || x.sgstPaise || x.igstPaise).sort(byPosRate);
  r.hsn = [...hsn.values()]
    .filter((x) => x.taxablePaise || x.cgstPaise || x.sgstPaise || x.igstPaise)
    .map((x) => ({ ...x, totalValuePaise: x.taxablePaise + x.cgstPaise + x.sgstPaise + x.igstPaise }))
    .sort((a, b) => a.sac.localeCompare(b.sac) || a.ratePct - b.ratePct);
  r.b2cl.sort((a, b) => a.invoiceNo.localeCompare(b.invoiceNo));
  r.cdnur.sort((a, b) => a.noteNo.localeCompare(b.noteNo));
  add(r.summary.net, r.summary.invoiced);
  add(r.summary.net, r.summary.credited, -1);

  // Table 13: one range per series and financial year (a period never mixes numbers otherwise)
  const ranges = (items: { no: string; fy: string; seq: number }[], nature: Gstr1Report['docs'][number]['nature']) => {
    const byFy = new Map<string, { no: string; seq: number }[]>();
    for (const x of items) byFy.set(x.fy, [...(byFy.get(x.fy) ?? []), x]);
    return [...byFy.keys()].sort().map((fy) => {
      const list = byFy.get(fy)!.sort((a, b) => a.seq - b.seq);
      return { nature, from: list[0]!.no, to: list.at(-1)!.no, total: list.length, cancelled: 0 };
    });
  };
  r.docs = [
    ...ranges(invoices.map((i) => ({ no: i.invoiceNo, fy: i.financialYear, seq: i.seq })), 'Invoices for outward supply'),
    ...ranges(creditNotes.map((c) => ({ no: c.creditNoteNo, fy: c.financialYear, seq: c.seq })), 'Credit Note'),
  ];
  return r;
}

// ───────────── CSV (GST Offline Tool section templates) ─────────────

const GST_STATE_NAME: Record<string, string> = Object.fromEntries(
  INDIAN_STATES.filter(([code]) => GST_STATE_CODES[code]).map(([code, en]) => [GST_STATE_CODES[code]!, en]),
);

/** "07-Delhi", as the Offline Tool writes a place of supply. */
export const posLabel = (code: string) => `${code}-${GST_STATE_NAME[code] ?? 'Other Territory'}`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "05-Dec-2026", India time. */
export function gstDate(d: Date): string {
  const ist = new Date(d.getTime() + 5.5 * 3_600_000);
  return `${String(ist.getUTCDate()).padStart(2, '0')}-${MONTHS[ist.getUTCMonth()]}-${ist.getUTCFullYear()}`;
}

/** Paise as rupees with two decimals, no grouping: 123456 → "1234.56", -5 → "-0.05". */
export const rupees = (paise: number) => `${paise < 0 ? '-' : ''}${Math.floor(Math.abs(paise) / 100)}.${String(Math.abs(paise) % 100).padStart(2, '0')}`;
const rate = (r: number) => (Number.isInteger(r) ? String(r) : r.toFixed(2).replace(/0+$/, ''));

const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export const csv = (header: string[], rows: string[][]) => [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';

export const GSTR1_SECTIONS = ['b2cs', 'b2cl', 'cdnur', 'hsn', 'docs'] as const;
export type Gstr1Section = (typeof GSTR1_SECTIONS)[number];

const SAC_DESCRIPTION: Record<string, string> = { '9982': 'Legal and accounting services', '998213': 'Legal documentation and certification services' };

export function gstr1Csv(r: Gstr1Report, section: Gstr1Section): string {
  switch (section) {
    case 'b2cs':
      return csv(
        ['Type', 'Place Of Supply', 'Rate', 'Applicable % of Tax Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
        r.b2cs.map((x) => ['OE', posLabel(x.placeOfSupply), rate(x.ratePct), '', rupees(x.taxablePaise), '', '']),
      );
    case 'b2cl':
      return csv(
        ['Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
        r.b2cl.map((x) => [x.invoiceNo, gstDate(x.issuedAt), rupees(x.invoiceValuePaise), posLabel(x.placeOfSupply), '', rate(x.ratePct), rupees(x.taxablePaise), '', '']),
      );
    case 'cdnur':
      return csv(
        ['UR Type', 'Note Number', 'Note Type', 'Place Of Supply', 'Note Date', 'Note Value', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount'],
        r.cdnur.map((x) => ['B2CL', x.noteNo, 'C', posLabel(x.placeOfSupply), gstDate(x.issuedAt), rupees(x.noteValuePaise), '', rate(x.ratePct), rupees(x.taxablePaise), '']),
      );
    case 'hsn':
      return csv(
        ['HSN', 'Description', 'UQC', 'Total Quantity', 'Total Value', 'Taxable Value', 'Integrated Tax Amount', 'Central Tax Amount', 'State/UT Tax Amount', 'Cess Amount', 'Rate'],
        r.hsn.map((x) => [x.sac, SAC_DESCRIPTION[x.sac] ?? '', 'NA', '0', rupees(x.totalValuePaise), rupees(x.taxablePaise), rupees(x.igstPaise), rupees(x.cgstPaise), rupees(x.sgstPaise), '', rate(x.ratePct)]),
      );
    case 'docs':
      return csv(
        ['Nature of Document', 'Sr. No. From', 'Sr. No. To', 'Total Number', 'Cancelled'],
        r.docs.map((x) => [x.nature, x.from, x.to, String(x.total), String(x.cancelled)]),
      );
  }
}

// ───────────── periods ─────────────

/**
 * A filing period of whole months in India time: "2026-12" alone (monthly filer) or
 * "2026-10".."2026-12" (quarterly). Returns the UTC instants [start, end).
 */
export function periodRange(from: string, to: string): { start: Date; end: Date; months: number } {
  const parse = (s: string) => {
    const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(s);
    if (!m) throw new Error('bad month');
    return Number(m[1]) * 12 + Number(m[2]) - 1;
  };
  const a = parse(from);
  const b = parse(to);
  if (b < a || b - a > 2) throw new Error('bad range');
  const istMidnight = (index: number) => new Date(Date.UTC(Math.floor(index / 12), index % 12, 1) - 5.5 * 3_600_000);
  return { start: istMidnight(a), end: istMidnight(b + 1), months: b - a + 1 };
}
