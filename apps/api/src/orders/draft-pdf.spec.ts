import { draftBlocks, draftFileName, renderDraftPdf } from './draft-pdf.js';

const pages = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;

describe('draft PDF', () => {
  it('"# " lines are headings, blank lines split paragraphs, single line breaks stay', () => {
    expect(draftBlocks('# AFFIDAVIT\r\n\r\nI, Priya,\nsay:\n\n\n1. That...\n#not a heading\n#   शपथ पत्र  ')).toEqual([
      { kind: 'heading', text: 'AFFIDAVIT' },
      { kind: 'para', text: 'I, Priya,\nsay:' },
      { kind: 'para', text: '1. That...\n#not a heading' },
      { kind: 'heading', text: 'शपथ पत्र' },
    ]);
  });

  it('renders English and Hindi on A4; long text flows onto more pages; e-stamp space pushes text down', async () => {
    const body = '# शपथ पत्र\n\nमैं, प्रिया कुमारी, शपथपूर्वक कथन करती हूं। I, PRIYA KUMARI, affirm.';
    const short = await renderDraftPdf({ body, title: 'affidavit (NS-1001), version 1', approved: true });
    expect(short.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pages(short)).toBe(1);
    expect(short.toString('latin1')).toMatch(/\/MediaBox \[0 0 595\.28 841\.89\]/);
    expect(short.toString('latin1')).toContain('Mukta'); // the embedded Devanagari font
    const long = await renderDraftPdf({ body: `${body}\n\n${'A long clause of the agreement. '.repeat(400)}`, title: 't', approved: false });
    expect(pages(long)).toBeGreaterThan(1);
    const filler = `${body}\n\n${'Text. '.repeat(330)}`;
    const plain = await renderDraftPdf({ body: filler, title: 't', approved: true });
    const stamped = await renderDraftPdf({ body: filler, title: 't', approved: true, topSpaceMm: 150 });
    expect(pages(stamped)).toBeGreaterThan(pages(plain));
  });

  it('file names are safe', () => {
    expect(draftFileName('NS-1001', 'affidavit', 2)).toBe('NS-1001-affidavit-v2.pdf');
    expect(draftFileName('NS-1001', '../x"y', 1)).toBe('NS-1001-xy-v1.pdf');
  });
});
