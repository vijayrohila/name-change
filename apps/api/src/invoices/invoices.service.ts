import { loadFonts } from '../orders/draft-pdf.js';
import { ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma, Role } from '@naamsaathi/db';
import { formatCaseNo, INDIAN_STATES, type DeliveryAddress } from '@naamsaathi/shared';
import PDFDocument from 'pdfkit';
import type { ServiceView } from '../catalogue/catalogue.service.js';
import { ENV, type Env } from '../config/env.js';
import { AAD, AAD_ROW, CryptoService } from '../core/crypto.service.js';
import { PrismaService } from '../core/prisma.service.js';
import { buildGstr1, gstr1Csv, periodRange, type Gstr1CreditNote, type Gstr1Invoice, type Gstr1Report, type Gstr1Section } from './gstr1.js';
import { creditNoteAmounts, creditNoteNumber, financialYear, GST_STATE_CODES, invoiceAmounts, invoiceNumber, placeOfSupply, ZERO, type InvoiceAmounts } from './gst.js';

type Tx = Prisma.TransactionClient;

/** What the invoice said when it was issued (stored encrypted: it holds the buyer's name and address). */
export interface InvoiceSnapshot {
  caseNo: string;
  seller: { legalName: string; gstin: string; address: string; state: string; stateCode: string };
  buyer: { name: string; state: string; stateCode: string; address: string | null };
  line: { description: string; sac: string; ratePct: number };
  reimbursementText: string | null;
  payment: { kind: string; reference: string | null; method: string | null };
}

const stateName = (code: string) => INDIAN_STATES.find(([c]) => c === code)?.[1] ?? code;

@Injectable()
export class InvoicesService {
  private readonly log = new Logger(InvoicesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  get enabled(): boolean {
    const e = this.env;
    return Boolean(e.SELLER_LEGAL_NAME && e.SELLER_GSTIN && e.SELLER_ADDRESS && e.SELLER_STATE_CODE);
  }

  /**
   * Issues the tax invoice for a captured payment. Called inside the transaction that records the
   * payment: the number is taken from a row-locked counter, so numbers are consecutive and a
   * rolled-back payment never burns one. Returns null when the seller details are not set (dev).
   */
  async issueInTx(tx: Tx, a: { paymentId: string; orderId: string; amountPaise: number; kind: string; razorpayPaymentId: string | null; method: string | null; service: ServiceView | undefined }): Promise<{ id: string; invoiceNo: string } | null> {
    if (!this.enabled) {
      this.log.warn('Seller details are not set: no GST invoice issued');
      return null;
    }
    const e = this.env;
    const o = await tx.order.findUniqueOrThrow({
      where: { id: a.orderId },
      select: { caseNumber: true, stateCode: true, gstBps: true, totalPaise: true, gstPaise: true, govtFeePaise: true, deliveryAddressEnc: true, plan: { select: { nameEn: true } }, customerId: true, customer: { select: { nameEnc: true } } },
    });
    const pos = placeOfSupply(o.stateCode, e.SELLER_STATE_CODE!);
    const sellerCode = GST_STATE_CODES[e.SELLER_STATE_CODE!]!;
    // earlier invoices of this order (an advance): the payment that completes it takes the exact remainder
    const before = await tx.invoice.aggregate({ where: { orderId: a.orderId }, _sum: { cgstPaise: true, sgstPaise: true, igstPaise: true, reimbursementPaise: true, totalPaise: true } });
    const invoiced = {
      taxPaise: (before._sum.cgstPaise ?? 0) + (before._sum.sgstPaise ?? 0) + (before._sum.igstPaise ?? 0),
      reimbursementPaise: before._sum.reimbursementPaise ?? 0,
      totalPaise: before._sum.totalPaise ?? 0,
    };
    const amounts = invoiceAmounts({ amountPaise: a.amountPaise, order: o, intraState: pos === sellerCode, invoiced });

    const now = new Date();
    const fy = financialYear(now);
    const seq = await nextSeq(tx, 'INV', fy);
    const invoiceNo = invoiceNumber(fy, seq);

    const address = o.deliveryAddressEnc ? this.crypto.decryptJson<DeliveryAddress>(o.deliveryAddressEnc, AAD.orderAddress) : null;
    const buyerState = o.stateCode === 'NRI' ? e.SELLER_STATE_CODE! : o.stateCode;
    const snapshot: InvoiceSnapshot = {
      caseNo: formatCaseNo(o.caseNumber),
      seller: { legalName: e.SELLER_LEGAL_NAME!, gstin: e.SELLER_GSTIN!, address: e.SELLER_ADDRESS!, state: stateName(e.SELLER_STATE_CODE!), stateCode: sellerCode },
      buyer: {
        name: this.crypto.decryptOptional(o.customer.nameEnc, AAD_ROW.userName(o.customerId)) ?? 'Customer',
        state: stateName(buyerState),
        stateCode: pos,
        address: address ? [address.line1, address.line2, address.city, `${stateName(address.stateCode)} ${address.pincode}`].filter(Boolean).join(', ') : null,
      },
      line: {
        description: `${a.service?.name.en ?? 'Service'}${o.plan ? ` (${o.plan.nameEn} plan)` : ''} for case ${formatCaseNo(o.caseNumber)}${a.kind === 'FULL' ? '' : `, ${a.kind.toLowerCase()} payment`}`,
        sac: e.INVOICE_SAC,
        ratePct: o.gstBps / 100, // the rate the order was priced at, not today's
      },
      reimbursementText: amounts.reimbursementPaise ? 'Government fee (e.g. stamp value) paid on your behalf as a pure agent; not part of the taxable value' : null,
      payment: { kind: a.kind, reference: a.razorpayPaymentId, method: a.method },
    };
    const created = await tx.invoice.create({
      data: {
        paymentId: a.paymentId,
        orderId: a.orderId,
        invoiceNo,
        financialYear: fy,
        seq,
        issuedAt: now,
        placeOfSupply: pos,
        ...amounts,
        snapshotEnc: this.crypto.encryptJson(snapshot, AAD.invoiceSnapshot),
      },
      select: { id: true },
    });
    return { id: created.id, invoiceNo };
  }

  /**
   * Credit note for a processed refund of an invoiced payment. Safe to call more than once and
   * from two places at the same time (the direct refund answer and the webhook): one credit
   * note per refund (unique refund_id; a losing transaction rolls back and burns no number).
   * Returns null when there is nothing to credit (no invoice: e.g. an extra payment);
   * `created` is false when an earlier call already issued it.
   */
  async issueCreditNoteInTx(tx: Tx, refundId: string): Promise<{ id: string; creditNoteNo: string; orderId: string; created: boolean } | null> {
    if (!this.enabled) return null;
    const existing = await tx.creditNote.findUnique({ where: { refundId }, select: { id: true, creditNoteNo: true, orderId: true } });
    if (existing) return { ...existing, created: false };
    const refund = await tx.refund.findUniqueOrThrow({ where: { id: refundId }, select: { amountPaise: true, status: true, reasonEnc: true, paymentId: true } });
    if (refund.status !== 'PROCESSED') return null;
    const inv = await tx.invoice.findUnique({ where: { paymentId: refund.paymentId } });
    if (!inv) return null;
    const prior = await tx.creditNote.aggregate({
      where: { invoiceId: inv.id },
      _sum: { taxablePaise: true, cgstPaise: true, sgstPaise: true, igstPaise: true, reimbursementPaise: true, totalPaise: true },
    });
    const sum = prior._sum;
    const credited: InvoiceAmounts = {
      taxablePaise: sum.taxablePaise ?? 0,
      cgstPaise: sum.cgstPaise ?? 0,
      sgstPaise: sum.sgstPaise ?? 0,
      igstPaise: sum.igstPaise ?? 0,
      reimbursementPaise: sum.reimbursementPaise ?? 0,
      totalPaise: sum.totalPaise ?? 0,
    };
    const amounts = creditNoteAmounts(refund.amountPaise, inv, credited);

    const now = new Date();
    const fy = financialYear(now);
    const seq = await nextSeq(tx, 'CN', fy);
    const creditNoteNo = creditNoteNumber(fy, seq);
    const base = this.crypto.decryptJson<InvoiceSnapshot>(inv.snapshotEnc, AAD.invoiceSnapshot);
    const snapshot: CreditNoteSnapshot = {
      ...base,
      against: { invoiceNo: inv.invoiceNo, issuedAt: inv.issuedAt.toISOString() },
      reason: this.crypto.decryptOptional(refund.reasonEnc, AAD.refundReason) ?? 'Refund',
    };
    const note = await tx.creditNote.create({
      data: {
        refundId,
        invoiceId: inv.id,
        orderId: inv.orderId,
        creditNoteNo,
        financialYear: fy,
        seq,
        issuedAt: now,
        ...amounts,
        snapshotEnc: this.crypto.encryptJson(snapshot, AAD.creditNoteSnapshot),
      },
      select: { id: true },
    });
    return { id: note.id, creditNoteNo, orderId: inv.orderId, created: true };
  }

  /** Credit notes of one order (customer: own orders only). Index credit_notes(order_id). */
  async listCreditNotes(viewer: { id: string; role: Role }, orderId: string) {
    if (viewer.role === 'CUSTOMER') {
      const own = await this.prisma.db.order.findFirst({ where: { id: orderId, customerId: viewer.id }, select: { id: true } });
      if (!own) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    }
    return this.prisma.db.creditNote.findMany({
      where: { orderId },
      orderBy: { issuedAt: 'asc' },
      select: { id: true, creditNoteNo: true, issuedAt: true, totalPaise: true, invoiceId: true },
    });
  }

  async creditNotePdf(viewer: { id: string; role: Role }, creditNoteId: string): Promise<{ fileName: string; pdf: Buffer }> {
    const cn = await this.prisma.db.creditNote.findUnique({ where: { id: creditNoteId } });
    if (!cn) throw new NotFoundException({ code: 'CREDIT_NOTE_NOT_FOUND', message: 'Credit note not found.' });
    if (viewer.role === 'CUSTOMER') {
      const own = await this.prisma.db.order.findFirst({ where: { id: cn.orderId, customerId: viewer.id }, select: { id: true } });
      if (!own) throw new NotFoundException({ code: 'CREDIT_NOTE_NOT_FOUND', message: 'Credit note not found.' });
    } else if (viewer.role === 'ADMIN') {
      await this.prisma.db.auditLog.create({ data: { actorId: viewer.id, actorRole: 'ADMIN', action: 'CREDIT_NOTE_VIEWED', entity: 'credit_note', entityId: creditNoteId }, select: { id: true } });
    } else {
      throw new ForbiddenException();
    }
    return creditNoteToPdf(cn, this.crypto);
  }

  /** Invoices of one order (customer: own orders only). Index invoices(order_id). */
  async listForOrder(viewer: { id: string; role: Role }, orderId: string) {
    if (viewer.role === 'CUSTOMER') {
      const own = await this.prisma.db.order.findFirst({ where: { id: orderId, customerId: viewer.id }, select: { id: true } });
      if (!own) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    }
    return this.prisma.db.invoice.findMany({
      where: { orderId },
      orderBy: { issuedAt: 'asc' },
      select: { id: true, invoiceNo: true, issuedAt: true, totalPaise: true, paymentId: true },
    });
  }

  /** The invoice as a PDF. Customers get their own only; an admin's view is audited. */
  async pdf(viewer: { id: string; role: Role }, invoiceId: string): Promise<{ fileName: string; pdf: Buffer }> {
    const db = this.prisma.db;
    const inv = await db.invoice.findUnique({ where: { id: invoiceId } });
    if (!inv) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice not found.' });
    if (viewer.role === 'CUSTOMER') {
      const own = await db.order.findFirst({ where: { id: inv.orderId, customerId: viewer.id }, select: { id: true } });
      if (!own) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice not found.' });
    } else if (viewer.role === 'ADMIN') {
      await db.auditLog.create({ data: { actorId: viewer.id, actorRole: 'ADMIN', action: 'INVOICE_VIEWED', entity: 'invoice', entityId: invoiceId }, select: { id: true } });
    } else {
      throw new ForbiddenException();
    }
    return invoiceToPdf(inv, this.crypto);
  }

  // ───────────── GSTR-1 ─────────────

  /**
   * GSTR-1 figures for whole months (India time). Two range scans on the issued_at indexes; the
   * rate and SAC come from each invoice's encrypted snapshot (what was printed on it), read once
   * per invoice. No personal data in the result. Every export is audited.
   */
  async gstr1(admin: { id: string }, q: { from: string; to: string }, section?: Gstr1Section): Promise<{ period: { from: string; to: string }; seller: { gstin: string | null; stateCode: string | null }; report: Gstr1Report; csv?: string }> {
    const { start, end } = periodRange(q.from, q.to);
    const db = this.prisma.db;
    const cols = { id: true, invoiceNo: true, financialYear: true, seq: true, issuedAt: true, placeOfSupply: true, taxablePaise: true, cgstPaise: true, sgstPaise: true, igstPaise: true, totalPaise: true, snapshotEnc: true } as const;
    const [invoices, notes] = await Promise.all([
      db.invoice.findMany({ where: { issuedAt: { gte: start, lt: end } }, orderBy: { issuedAt: 'asc' }, select: cols }),
      db.creditNote.findMany({
        where: { issuedAt: { gte: start, lt: end } },
        orderBy: { issuedAt: 'asc' },
        select: { creditNoteNo: true, financialYear: true, seq: true, issuedAt: true, taxablePaise: true, cgstPaise: true, sgstPaise: true, igstPaise: true, totalPaise: true, invoice: { select: cols } },
      }),
    ]);
    const line = new Map<string, { ratePct: number; sac: string }>();
    const lineOf = (inv: { id: string; snapshotEnc: Uint8Array }) => {
      let l = line.get(inv.id);
      if (!l) {
        const s = this.crypto.decryptJson<InvoiceSnapshot>(inv.snapshotEnc, AAD.invoiceSnapshot);
        l = { ratePct: s.line.ratePct, sac: s.line.sac };
        line.set(inv.id, l);
      }
      return l;
    };
    const toInv = ({ snapshotEnc: _s, id: _i, ...inv }: (typeof invoices)[number]): Gstr1Invoice => ({ ...inv, ...lineOf({ id: _i, snapshotEnc: _s }) });
    const report = buildGstr1(
      invoices.map(toInv),
      notes.map(({ invoice, ...cn }): Gstr1CreditNote => ({ ...cn, invoice: toInv(invoice) })),
      this.enabled ? GST_STATE_CODES[this.env.SELLER_STATE_CODE!]! : '00',
    );
    await db.auditLog.create({
      data: { actorId: admin.id, actorRole: 'ADMIN', action: section ? 'GSTR1_EXPORTED' : 'GSTR1_VIEWED', entity: 'gstr1', entityId: `${q.from}..${q.to}`, ...(section && { metadata: { section } }) },
      select: { id: true },
    });
    return {
      period: { from: q.from, to: q.to },
      seller: { gstin: this.env.SELLER_GSTIN ?? null, stateCode: this.env.SELLER_STATE_CODE ?? null },
      report,
      ...(section && { csv: gstr1Csv(report, section) }),
    };
  }
}

type InvoiceRow = Prisma.InvoiceGetPayload<object>;
type CreditNoteRow = Prisma.CreditNoteGetPayload<object>;

async function invoiceToPdf(inv: InvoiceRow, crypto: CryptoService): Promise<{ fileName: string; pdf: Buffer }> {
  const snapshot = crypto.decryptJson<InvoiceSnapshot>(inv.snapshotEnc, AAD.invoiceSnapshot);
  return { fileName: `${inv.invoiceNo.replace(/\//g, '-')}.pdf`, pdf: await renderInvoicePdf(inv, snapshot) };
}

async function creditNoteToPdf(cn: CreditNoteRow, crypto: CryptoService): Promise<{ fileName: string; pdf: Buffer }> {
  const s = crypto.decryptJson<CreditNoteSnapshot>(cn.snapshotEnc, AAD.creditNoteSnapshot);
  const doc = { ...cn, invoiceNo: cn.creditNoteNo, placeOfSupply: s.buyer.stateCode };
  const pdf = await renderInvoicePdf(doc, s, { againstNo: s.against.invoiceNo, againstDate: new Date(s.against.issuedAt), reason: s.reason });
  return { fileName: `${cn.creditNoteNo.replace(/\//g, '-')}.pdf`, pdf };
}

/**
 * The PDF of an invoice or credit note for the customer's email (the background sender calls it
 * just before sending, so no PDF is ever stored in the queue). Null if it no longer exists.
 */
export async function documentPdfForEmail(
  db: Pick<PrismaService['db'], 'invoice' | 'creditNote'>,
  crypto: CryptoService,
  ref: { kind: 'INVOICE' | 'CREDIT_NOTE'; id: string },
): Promise<{ fileName: string; pdf: Buffer } | null> {
  if (ref.kind === 'INVOICE') {
    const inv = await db.invoice.findUnique({ where: { id: ref.id } });
    return inv ? invoiceToPdf(inv, crypto) : null;
  }
  const cn = await db.creditNote.findUnique({ where: { id: ref.id } });
  return cn ? creditNoteToPdf(cn, crypto) : null;
}

/** Next number in a series ("INV" or "CN") for a financial year, from a row-locked counter. */
async function nextSeq(tx: Tx, series: 'INV' | 'CN', fy: string): Promise<number> {
  await tx.$executeRaw`INSERT INTO "invoice_counters" ("series", "financial_year", "last_seq") VALUES (${series}, ${fy}, 0) ON CONFLICT DO NOTHING`;
  const [row] = await tx.$queryRaw<{ last_seq: number }[]>`UPDATE "invoice_counters" SET "last_seq" = "last_seq" + 1 WHERE "series" = ${series} AND "financial_year" = ${fy} RETURNING "last_seq"`;
  return Number(row!.last_seq);
}

export interface CreditNoteSnapshot extends InvoiceSnapshot {
  against: { invoiceNo: string; issuedAt: string };
  reason: string;
}

// ───────────── PDF ─────────────

/** Rupees as text, the Indian way (lakh, crore): 8258.82 → "Eight Thousand Two Hundred Fifty-Eight Rupees and Eighty-Two Paise". */
export function amountInWords(paise: number): string {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (n: number) => (n < 20 ? ones[n]! : `${tens[Math.floor(n / 10)]}${n % 10 ? `-${ones[n % 10]}` : ''}`);
  const three = (n: number) => [n >= 100 ? `${ones[Math.floor(n / 100)]} Hundred` : '', n % 100 ? two(n % 100) : ''].filter(Boolean).join(' ');
  const words = (n: number): string => {
    if (n === 0) return 'Zero';
    const parts: string[] = [];
    const crore = Math.floor(n / 10_000_000);
    const lakh = Math.floor((n % 10_000_000) / 100_000);
    const thousand = Math.floor((n % 100_000) / 1000);
    const rest = n % 1000;
    if (crore) parts.push(`${words(crore)} Crore`);
    if (lakh) parts.push(`${two(lakh)} Lakh`);
    if (thousand) parts.push(`${two(thousand)} Thousand`);
    if (rest) parts.push(three(rest));
    return parts.join(' ');
  };
  const r = Math.floor(paise / 100);
  const p = paise % 100;
  return `${words(r)} ${r === 1 ? 'Rupee' : 'Rupees'}${p ? ` and ${two(p)} ${p === 1 ? 'Paisa' : 'Paise'}` : ''} Only`;
}

const money = (paise: number) => `Rs. ${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function renderInvoicePdf(
  inv: { invoiceNo: string; issuedAt: Date; placeOfSupply: string; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; reimbursementPaise: number; totalPaise: number },
  s: InvoiceSnapshot,
  credit?: { againstNo: string; againstDate: Date; reason: string },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const title = credit ? 'CREDIT NOTE' : 'TAX INVOICE';
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${credit ? 'Credit note' : 'Tax invoice'} ${inv.invoiceNo}`, Author: s.seller.legalName } });
    // Mukta (Latin + Devanagari): a buyer name or address in Hindi prints correctly
    const fonts = loadFonts();
    doc.registerFont('ns', fonts.regular);
    doc.registerFont('ns-bold', fonts.bold);
    doc.font('ns');
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width - 96;
    const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' }).format(inv.issuedAt);
    doc.font('ns-bold').fontSize(18).text(title, { align: 'center' });
    doc.moveDown(0.8);

    const top = doc.y;
    doc.font('ns-bold').fontSize(11).text(s.seller.legalName, 48, top, { width: W / 2 });
    doc.font('ns').fontSize(9).text(s.seller.address, { width: W / 2 }).text(`GSTIN: ${s.seller.gstin}`).text(`State: ${s.seller.state} (${s.seller.stateCode})`);
    doc.font('ns').fontSize(9).text(`${credit ? 'Credit note' : 'Invoice'} no.: ${inv.invoiceNo}`, 48 + W / 2, top, { width: W / 2, align: 'right' }).text(`Date: ${date}`, { align: 'right' }).text(`Case: ${s.caseNo}`, { align: 'right' });
    if (credit) {
      const d = new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' }).format(credit.againstDate);
      doc.text(`Against invoice ${credit.againstNo} dated ${d}`, { align: 'right' });
    }
    doc.moveDown(2);

    doc.x = 48;
    doc.font('ns-bold').fontSize(10).text('Bill to');
    doc.font('ns').fontSize(9).text(s.buyer.name);
    if (s.buyer.address) doc.text(s.buyer.address, { width: W });
    doc.text(`State: ${s.buyer.state} (${s.buyer.stateCode}) · Unregistered person`);
    doc.text(`Place of supply: ${s.buyer.state} (${inv.placeOfSupply})`);
    doc.moveDown(1.2);

    // table
    const cols = [
      { h: 'Description', w: W * 0.42 },
      { h: 'SAC', w: W * 0.1 },
      { h: 'Taxable value', w: W * 0.16 },
      { h: 'GST', w: W * 0.16 },
      { h: 'Amount', w: W * 0.16 },
    ];
    const row = (cells: string[], bold = false) => {
      const y = doc.y;
      let x = 48;
      doc.font(bold ? 'ns-bold' : 'ns').fontSize(9);
      const heights = cells.map((c, i) => doc.heightOfString(c, { width: cols[i]!.w - 6 }));
      cells.forEach((c, i) => {
        doc.text(c, x + 3, y + 4, { width: cols[i]!.w - 6, align: i >= 2 ? 'right' : 'left' });
        x += cols[i]!.w;
      });
      const h = Math.max(...heights) + 8;
      doc.moveTo(48, y + h).lineTo(48 + W, y + h).strokeColor('#cccccc').stroke();
      doc.y = y + h;
    };
    row(cols.map((c) => c.h), true);
    const tax = inv.cgstPaise + inv.sgstPaise + inv.igstPaise;
    row([s.line.description, s.line.sac, money(inv.taxablePaise), `${s.line.ratePct}%: ${money(tax)}`, money(inv.taxablePaise + tax)]);
    if (inv.reimbursementPaise) row([s.reimbursementText ?? 'Government fee', '', '', '', money(inv.reimbursementPaise)]);
    doc.moveDown(0.8);

    const line = (label: string, value: string, bold = false) => {
      doc.font(bold ? 'ns-bold' : 'ns').fontSize(bold ? 11 : 9);
      const y = doc.y;
      doc.text(label, 48 + W * 0.5, y, { width: W * 0.3 });
      doc.text(value, 48 + W * 0.8, y, { width: W * 0.2, align: 'right' });
    };
    line('Taxable value', money(inv.taxablePaise));
    if (inv.igstPaise) line(`IGST @ ${s.line.ratePct}%`, money(inv.igstPaise));
    else {
      line(`CGST @ ${s.line.ratePct / 2}%`, money(inv.cgstPaise));
      line(`SGST @ ${s.line.ratePct / 2}%`, money(inv.sgstPaise));
    }
    if (inv.reimbursementPaise) line('Government fee (pure agent)', money(inv.reimbursementPaise));
    doc.moveDown(0.3);
    line(credit ? 'Total credited' : 'Total', money(inv.totalPaise), true);
    doc.moveDown(1);
    doc.x = 48;
    doc.font('ns').fontSize(9).text(`Amount in words: ${amountInWords(inv.totalPaise)}`, { width: W });
    doc.text('Tax payable on reverse charge: No');
    if (credit) doc.text(`Reason: refund. ${credit.reason}`, { width: W });
    doc.moveDown(0.6);
    doc.text(`Paid online${s.payment.method ? ` (${s.payment.method})` : ''}${s.payment.reference ? `, payment reference ${s.payment.reference}` : ''}.`, { width: W });
    doc.moveDown(2);
    doc.font('ns-bold').text(`For ${s.seller.legalName}`, { align: 'right' });
    doc.moveDown(2);
    doc.font('ns').text('Authorised signatory', { align: 'right' });
    doc.end();
  });
}
