import { readFileSync } from 'node:fs';
import type { FastifyReply } from 'fastify';
import PDFDocument from 'pdfkit';

/**
 * Print-ready PDF of a draft (affidavit, newspaper ad, agreement, notice), A4, in English and/or
 * Hindi. Mukta (SIL Open Font License, the website's font) covers Latin and Devanagari; pdfkit's
 * fontkit shapes the Devanagari conjuncts and vowel signs.
 *
 * The text is printed as written, with two small conventions the admin uses in the draft box:
 *  - a line starting with "# " is a centred bold heading;
 *  - a blank line starts a new paragraph (single line breaks are kept).
 * `topSpaceMm` leaves the top of the first page empty for the e-stamp certificate header.
 * A draft the customer has not approved carries a "DRAFT – NOT APPROVED" mark on every page.
 */

const FONT_DIR = new URL('../../assets/fonts/', import.meta.url);
let fonts: { regular: Buffer; bold: Buffer } | null = null;
/** Mukta regular and bold (Latin + Devanagari), read once. Also used by the GST invoice PDF. */
export const loadFonts = () => (fonts ??= { regular: readFileSync(new URL('Mukta-Regular.ttf', FONT_DIR)), bold: readFileSync(new URL('Mukta-Bold.ttf', FONT_DIR)) });

const MM = 72 / 25.4;
export const MAX_TOP_SPACE_MM = 200;

export interface DraftPdfInput {
  body: string;
  /** e.g. "Affidavit (NS-1001), version 2": PDF metadata only, never printed */
  title: string;
  approved: boolean;
  topSpaceMm?: number;
}

type Block = { kind: 'heading' | 'para'; text: string };

/** Splits the draft text into headings and paragraphs (pure; exported for tests). */
export function draftBlocks(body: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: 'para', text: para.join('\n') });
    para = [];
  };
  for (const raw of body.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (/^#\s+/.test(line)) {
      flush();
      blocks.push({ kind: 'heading', text: line.replace(/^#\s+/, '') });
    } else if (line.trim() === '') {
      flush();
    } else {
      para.push(line);
    }
  }
  flush();
  return blocks;
}

/** "NS-1001-affidavit-v2.pdf" */
export const draftFileName = (caseNo: string, kind: string, version: number) => `${caseNo}-${kind.replace(/[^a-z0-9_-]/gi, '')}-v${version}.pdf`;

export function renderDraftPdf(d: DraftPdfInput): Promise<Buffer> {
  const f = loadFonts();
  return new Promise((resolve, reject) => {
    const margin = { top: 20 * MM, bottom: 22 * MM, left: 25 * MM, right: 22 * MM };
    const doc = new PDFDocument({ size: 'A4', margins: margin, bufferPages: true, info: { Title: d.title, Producer: 'NaamSaathi', Creator: 'NaamSaathi' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.registerFont('body', f.regular);
    doc.registerFont('bold', f.bold);

    const width = doc.page.width - margin.left - margin.right;
    const top = Math.min(Math.max(d.topSpaceMm ?? 0, 0), MAX_TOP_SPACE_MM) * MM;
    if (top) doc.y = margin.top + top;

    for (const b of draftBlocks(d.body)) {
      if (b.kind === 'heading') {
        doc.font('bold').fontSize(15).text(b.text, margin.left, doc.y, { width, align: 'center' });
        doc.moveDown(0.6);
      } else {
        doc.font('body').fontSize(12).text(b.text, margin.left, doc.y, { width, align: 'justify', lineGap: 3 });
        doc.moveDown(0.8);
      }
    }

    // page numbers (and the not-approved mark) once the page count is known
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0; // writing in the footer area must not add a page
      doc.font('body').fontSize(9).fillColor('#555555').text(`Page ${i + 1} of ${range.count}`, margin.left, doc.page.height - 14 * MM, { width, align: 'center', lineBreak: false });
      if (!d.approved) {
        doc.save();
        doc.rotate(-35, { origin: [doc.page.width / 2, doc.page.height / 2] });
        doc.font('bold').fontSize(54).fillColor('#c0392b').fillOpacity(0.15).text('DRAFT – NOT APPROVED', 0, doc.page.height / 2 - 30, { width: doc.page.width, align: 'center', lineBreak: false });
        doc.restore();
        doc.fillOpacity(1);
      }
      doc.page.margins.bottom = bottom;
      doc.fillColor('#000000');
    }
    doc.end();
  });
}

/** Sends a generated PDF as a download (never cached). */
export function sendPdf(reply: FastifyReply, file: { fileName: string; pdf: Buffer }) {
  void reply
    .header('content-type', 'application/pdf')
    .header('content-disposition', `attachment; filename="${file.fileName}"`)
    .header('cache-control', 'private, no-store')
    .send(file.pdf);
}
