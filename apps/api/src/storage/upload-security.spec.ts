import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ClamAvScanner, ScannerUnavailableError } from './clamav.js';
import { stripImageMetadata } from './metadata.js';

// ───────── test images ─────────

function seg(marker: number, body: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head[0] = 0xff;
  head[1] = marker;
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

/** Little-endian TIFF: IFD0 with Orientation=6 and a GPS pointer; GPS IFD with a latitude (rational x3). */
function exifWithGps(): Buffer {
  const t = Buffer.alloc(120);
  t.write('II', 0, 'latin1');
  t.writeUInt16LE(42, 2);
  t.writeUInt32LE(8, 4); // IFD0 at 8
  t.writeUInt16LE(2, 8); // two entries
  // Orientation (0x0112), SHORT, 1, value 6
  t.writeUInt16LE(0x0112, 10); t.writeUInt16LE(3, 12); t.writeUInt32LE(1, 14); t.writeUInt16LE(6, 18);
  // GPS IFD pointer (0x8825), LONG, 1, offset 38
  t.writeUInt16LE(0x8825, 22); t.writeUInt16LE(4, 24); t.writeUInt32LE(1, 26); t.writeUInt32LE(38, 30);
  t.writeUInt32LE(0, 34); // no next IFD
  t.writeUInt16LE(1, 38); // GPS IFD: one entry
  // GPSLatitude (0x0002), RATIONAL, 3 → 24 bytes at offset 56
  t.writeUInt16LE(0x0002, 40); t.writeUInt16LE(5, 42); t.writeUInt32LE(3, 44); t.writeUInt32LE(56, 48);
  t.writeUInt32LE(0, 52);
  for (let k = 0; k < 6; k++) t.writeUInt32LE(28 + k, 56 + k * 4); // "28°..." non-zero data
  return Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]);
}

const SCAN_AND_IMAGE = Buffer.from([0xff, 0xda, 0x00, 0x08, 1, 2, 3, 4, 5, 6, 0x11, 0x22, 0xff, 0xd9]);

function jpeg(...segments: Buffer[]): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...segments, SCAN_AND_IMAGE]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]); // CRC not checked here
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// ───────── metadata ─────────

describe('stripImageMetadata', () => {
  it('wipes the GPS block in a JPEG but keeps Orientation and the image data', () => {
    const src = jpeg(seg(0xe0, Buffer.from('JFIF\0\x01\x01', 'latin1')), seg(0xe1, exifWithGps()));
    const out = stripImageMetadata(src, 'image/jpeg');
    expect(out.changed).toBe(true);
    expect(out.bytes.length).toBe(src.length); // wiped in place
    const tiffAt = out.bytes.indexOf('Exif\0\0', 0, 'latin1') + 6;
    const tiff = out.bytes.subarray(tiffAt);
    expect(tiff.readUInt16LE(18)).toBe(6); // Orientation untouched
    expect(tiff.readUInt16LE(38)).toBe(0); // GPS directory now empty
    expect(tiff.subarray(40, 80).every((b) => b === 0)).toBe(true); // entry and coordinates gone
    expect(out.bytes.subarray(out.bytes.length - SCAN_AND_IMAGE.length).equals(SCAN_AND_IMAGE)).toBe(true);
    expect(src.subarray(tiffAt + 56, tiffAt + 60).readUInt32LE(0)).toBe(28); // the input was not edited
  });

  it('drops XMP, IPTC and comment segments from a JPEG', () => {
    const xmp = seg(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>GPS</x:xmpmeta>', 'latin1'));
    const iptc = seg(0xed, Buffer.from('Photoshop 3.0\0', 'latin1'));
    const com = seg(0xfe, Buffer.from('taken at home', 'latin1'));
    const keep = seg(0xdb, Buffer.alloc(10, 7)); // a quantisation table
    const out = stripImageMetadata(jpeg(xmp, keep, iptc, com), 'image/jpeg');
    expect(out.changed).toBe(true);
    expect(out.bytes.equals(jpeg(keep))).toBe(true);
  });

  it('returns a clean JPEG unchanged (same buffer)', () => {
    const src = jpeg(seg(0xdb, Buffer.alloc(10, 7)));
    const out = stripImageMetadata(src, 'image/jpeg');
    expect(out.changed).toBe(false);
    expect(out.bytes).toBe(src);
  });

  it('leaves a malformed JPEG alone', () => {
    const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]), Buffer.alloc(5)]);
    expect(stripImageMetadata(broken, 'image/jpeg')).toEqual({ bytes: broken, changed: false });
  });

  it('drops text, EXIF and time chunks from a PNG', () => {
    const ihdr = pngChunk('IHDR', Buffer.alloc(13, 1));
    const idat = pngChunk('IDAT', Buffer.alloc(20, 2));
    const iend = pngChunk('IEND', Buffer.alloc(0));
    const src = Buffer.concat([
      PNG_SIG, ihdr,
      pngChunk('tEXt', Buffer.from('Comment\0secret', 'latin1')),
      pngChunk('eXIf', Buffer.alloc(8)),
      pngChunk('tIME', Buffer.alloc(7)),
      idat,
      pngChunk('iTXt', Buffer.from('XML:com.adobe.xmp\0', 'latin1')),
      iend,
    ]);
    const out = stripImageMetadata(src, 'image/png');
    expect(out.changed).toBe(true);
    expect(out.bytes.equals(Buffer.concat([PNG_SIG, ihdr, idat, iend]))).toBe(true);
  });

  it('leaves PDFs and truncated PNGs alone', () => {
    const pdf = Buffer.from('%PDF-1.7\n/Author (x)\n%%EOF');
    expect(stripImageMetadata(pdf, 'application/pdf').changed).toBe(false);
    const truncated = Buffer.concat([PNG_SIG, pngChunk('IHDR', Buffer.alloc(13)).subarray(0, 10)]);
    expect(stripImageMetadata(truncated, 'image/png')).toEqual({ bytes: truncated, changed: false });
  });
});

// ───────── clamd client against a fake clamd ─────────

let server: Server | undefined;
afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

/** A fake clamd: reads the zINSTREAM stream, then answers with `reply(received)` (or never). */
function fakeClamd(reply: ((received: Buffer) => string) | null): Promise<number> {
  server = createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d as Buffer]);
      const cmd = 'zINSTREAM\0';
      if (buf.length < cmd.length) return;
      let o = cmd.length;
      const body: Buffer[] = [];
      while (o + 4 <= buf.length) {
        const n = buf.readUInt32BE(o);
        if (n === 0) {
          if (reply) sock.end(reply(Buffer.concat(body)) + '\0');
          return;
        }
        if (o + 4 + n > buf.length) return;
        body.push(buf.subarray(o + 4, o + 4 + n));
        o += 4 + n;
      }
    });
    sock.on('error', () => {});
  });
  return new Promise((r) => server!.listen(0, '127.0.0.1', () => r((server!.address() as { port: number }).port)));
}

describe('ClamAvScanner', () => {
  it('streams the whole file and reports clean', async () => {
    let got = 0;
    const port = await fakeClamd((b) => ((got = b.length), 'stream: OK'));
    const file = Buffer.alloc(200_000, 9); // more than one 64 KB chunk
    await expect(new ClamAvScanner('127.0.0.1', port).scan(file)).resolves.toEqual({ clean: true });
    expect(got).toBe(file.length);
  });

  it('reports a found signature', async () => {
    const port = await fakeClamd((b) => (b.includes('EICAR') ? 'stream: Eicar-Test-Signature FOUND' : 'stream: OK'));
    await expect(new ClamAvScanner('127.0.0.1', port).scan(Buffer.from('X5O...EICAR-STANDARD'))).resolves.toEqual({
      clean: false,
      signature: 'Eicar-Test-Signature',
    });
  });

  it('treats errors, silence and refused connections as unavailable', async () => {
    let port = await fakeClamd(() => 'INSTREAM size limit exceeded. ERROR');
    await expect(new ClamAvScanner('127.0.0.1', port).scan(Buffer.from('a'))).rejects.toBeInstanceOf(ScannerUnavailableError);
    await new Promise<void>((r) => server!.close(() => r()));

    port = await fakeClamd(null); // never answers
    await expect(new ClamAvScanner('127.0.0.1', port, 200).scan(Buffer.from('a'))).rejects.toThrow(/timeout/);
    await new Promise<void>((r) => server!.close(() => r()));
    server = undefined;

    await expect(new ClamAvScanner('127.0.0.1', port, 500).scan(Buffer.from('a'))).rejects.toBeInstanceOf(ScannerUnavailableError);
  });
});
