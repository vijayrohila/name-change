/**
 * GST rules for our tax invoices (CGST Act 2017, CGST Rule 46). Pure functions, integer paise.
 * Have the chartered accountant confirm the SAC code and the place-of-supply choices before launch.
 */

/** Two-digit GST state codes, keyed by the state codes the site uses (packages/shared INDIAN_STATES). */
export const GST_STATE_CODES: Record<string, string> = {
  JK: '01', HP: '02', PB: '03', CH: '04', UK: '05', HR: '06', DL: '07', RJ: '08', UP: '09', BR: '10',
  SK: '11', AR: '12', NL: '13', MN: '14', MZ: '15', TR: '16', ML: '17', AS: '18', WB: '19', JH: '20',
  OD: '21', CG: '22', MP: '23', GJ: '24', DH: '26', MH: '27', KA: '29', GA: '30', LD: '31', KL: '32',
  TN: '33', PY: '34', AN: '35', TG: '36', AP: '37', LA: '38',
};

const IST_MS = 5.5 * 60 * 60_000;

/** Indian financial year (April to March) of a moment, in India time: "2026-27". */
export function financialYear(at: Date): string {
  const ist = new Date(at.getTime() + IST_MS);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1; // April = month 3
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** "NS/26-27/000001": unique and consecutive within the year, 15 characters (the limit is 16). */
export function invoiceNumber(fy: string, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1 || seq > 999_999) throw new Error('Invoice sequence out of range');
  return `NS/${fy.slice(2, 4)}-${fy.slice(5, 7)}/${String(seq).padStart(6, '0')}`;
}

/**
 * Place of supply for a service to an unregistered person: the customer's state on record;
 * a customer outside India (NRI) is billed at our own state (have the CA confirm export rules).
 */
export function placeOfSupply(customerStateCode: string, sellerStateCode: string): string {
  return GST_STATE_CODES[customerStateCode] ?? GST_STATE_CODES[sellerStateCode] ?? '00';
}

export interface InvoiceAmounts {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  reimbursementPaise: number;
  totalPaise: number;
}

/**
 * The tax parts of one payment. A full payment takes the order's parts exactly; a part payment
 * (advance or balance) takes them in proportion, and any rounding paisa goes to the taxable value,
 * so the parts always add up to exactly what was paid. Same state: CGST + SGST (half each);
 * another state: IGST.
 */
export function invoiceAmounts(a: {
  amountPaise: number;
  order: { totalPaise: number; gstPaise: number; govtFeePaise: number | null };
  intraState: boolean;
  /** what earlier invoices of the same order already carried (an advance) */
  invoiced?: { taxPaise: number; reimbursementPaise: number; totalPaise: number };
}): InvoiceAmounts {
  const { amountPaise: amount, order } = a;
  if (!Number.isInteger(amount) || amount <= 0 || amount > order.totalPaise) throw new Error('Payment does not fit the order');
  const govt = order.govtFeePaise ?? 0;
  const before = a.invoiced ?? { taxPaise: 0, reimbursementPaise: 0, totalPaise: 0 };
  // the payment that completes the order takes exactly what is left, so the parts add up to the order
  const completes = before.totalPaise + amount === order.totalPaise;
  const tax = completes ? order.gstPaise - before.taxPaise : Math.round((order.gstPaise * amount) / order.totalPaise);
  const reimbursement = completes ? govt - before.reimbursementPaise : Math.round((govt * amount) / order.totalPaise);
  const taxable = amount - tax - reimbursement;
  const cgst = a.intraState ? Math.floor(tax / 2) : 0;
  const sgst = a.intraState ? tax - cgst : 0;
  return {
    taxablePaise: taxable,
    cgstPaise: cgst,
    sgstPaise: sgst,
    igstPaise: a.intraState ? 0 : tax,
    reimbursementPaise: reimbursement,
    totalPaise: amount,
  };
}

export const ZERO: InvoiceAmounts = { taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, reimbursementPaise: 0, totalPaise: 0 };

/** "CN/26-27/000001": credit notes have their own consecutive series per financial year. */
export function creditNoteNumber(fy: string, seq: number): string {
  return invoiceNumber(fy, seq).replace(/^NS\//, 'CN/');
}

/**
 * The parts a refund takes back from its invoice: all of them for a full refund, otherwise in
 * proportion (rounding goes to the taxable value, so the parts add up to the refund exactly).
 * The tax kind (CGST + SGST or IGST) is the invoice's.
 */
export function creditNoteAmounts(refundPaise: number, inv: InvoiceAmounts, credited: InvoiceAmounts = ZERO): InvoiceAmounts {
  if (!Number.isInteger(refundPaise) || refundPaise <= 0 || refundPaise + credited.totalPaise > inv.totalPaise) throw new Error('Refund does not fit the invoice');
  // The refund that completes the invoice takes exactly what is left, so all credit notes of an
  // invoice add up to it to the paisa, however many part refunds came before.
  if (refundPaise + credited.totalPaise === inv.totalPaise) {
    return {
      taxablePaise: inv.taxablePaise - credited.taxablePaise,
      cgstPaise: inv.cgstPaise - credited.cgstPaise,
      sgstPaise: inv.sgstPaise - credited.sgstPaise,
      igstPaise: inv.igstPaise - credited.igstPaise,
      reimbursementPaise: inv.reimbursementPaise - credited.reimbursementPaise,
      totalPaise: refundPaise,
    };
  }
  const invTax = inv.cgstPaise + inv.sgstPaise + inv.igstPaise;
  const tax = Math.round((invTax * refundPaise) / inv.totalPaise);
  const reimbursement = Math.round((inv.reimbursementPaise * refundPaise) / inv.totalPaise);
  const intra = inv.igstPaise === 0;
  const cgst = intra ? Math.floor(tax / 2) : 0;
  return {
    taxablePaise: refundPaise - tax - reimbursement,
    cgstPaise: cgst,
    sgstPaise: intra ? tax - cgst : 0,
    igstPaise: intra ? 0 : tax,
    reimbursementPaise: reimbursement,
    totalPaise: refundPaise,
  };
}
