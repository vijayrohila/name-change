import type { DocumentMimeType } from '@naamsaathi/shared';

/**
 * Removes personal metadata from uploaded photos (docs/STANDARDS.md 1.4) without re-encoding
 * them, so quality is untouched and no native image library is needed.
 *
 * JPEG: the GPS block inside EXIF is wiped (a phone photo of an ID taken at home carries the home's
 *       location); the rest of EXIF stays, because the Orientation tag keeps photos upright.
 *       XMP (which can repeat the location), IPTC (APP13) and comment segments are removed.
 * PNG:  text, EXIF and time chunks are removed.
 * PDF:  left as it is (no image location data; the virus scan covers active content).
 *
 * Anything that does not parse cleanly is returned unchanged rather than risking a broken file.
 */
export function stripImageMetadata(bytes: Buffer, mime: DocumentMimeType): { bytes: Buffer; changed: boolean } {
  try {
    if (mime === 'image/jpeg') return stripJpeg(bytes);
    if (mime === 'image/png') return stripPng(bytes);
  } catch {
    // malformed: keep the original (it already passed the magic-byte check)
  }
  return { bytes, changed: false };
}

// ───────────── JPEG ─────────────

const SOI = 0xd8;
const SOS = 0xda;
const EOI = 0xd9;
const APP1 = 0xe1;
const APP13 = 0xed;
const COM = 0xfe;

function stripJpeg(src: Buffer): { bytes: Buffer; changed: boolean } {
  if (src[0] !== 0xff || src[1] !== SOI) return { bytes: src, changed: false };
  const parts: Buffer[] = [src.subarray(0, 2)];
  let changed = false;
  let i = 2;
  while (i + 4 <= src.length) {
    if (src[i] !== 0xff) return { bytes: src, changed: false }; // not a marker where one must be
    const marker = src[i + 1]!;
    if (marker === SOS || marker === EOI) {
      parts.push(src.subarray(i)); // image data to the end: copied as it is
      return { bytes: changed ? Buffer.concat(parts) : src, changed };
    }
    if (marker >= 0xd0 && marker <= 0xd7) {
      parts.push(src.subarray(i, i + 2)); // restart markers have no length
      i += 2;
      continue;
    }
    const len = src.readUInt16BE(i + 2);
    const end = i + 2 + len;
    if (len < 2 || end > src.length) return { bytes: src, changed: false };
    const seg = Buffer.from(src.subarray(i, end)); // a copy we may edit
    const body = seg.subarray(4);

    if (marker === APP1 && body.subarray(0, 6).toString('latin1') === 'Exif\0\0') {
      if (wipeExifGps(body.subarray(6))) changed = true;
      parts.push(seg);
    } else if ((marker === APP1 && body.subarray(0, 29).toString('latin1') === 'http://ns.adobe.com/xap/1.0/\0') || marker === APP13 || marker === COM) {
      changed = true; // XMP, IPTC / Photoshop, comment: dropped
    } else {
      parts.push(seg);
    }
    i = end;
  }
  return { bytes: src, changed: false }; // no image data found: leave it
}

/** Zeroes the GPS IFD (its entries and the values they point to) in place. True if there was one. */
function wipeExifGps(tiff: Buffer): boolean {
  if (tiff.length < 8) return false;
  const le = tiff.toString('latin1', 0, 2) === 'II';
  if (!le && tiff.toString('latin1', 0, 2) !== 'MM') return false;
  const u16 = (o: number) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o: number) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  const ifd0 = u32(4);
  if (ifd0 + 2 > tiff.length) return false;
  const n0 = u16(ifd0);
  let gpsOffset = -1;
  for (let k = 0; k < n0; k++) {
    const e = ifd0 + 2 + k * 12;
    if (e + 12 > tiff.length) return false;
    if (u16(e) === 0x8825) gpsOffset = u32(e + 8);
  }
  if (gpsOffset < 0 || gpsOffset + 2 > tiff.length) return false;
  const n = u16(gpsOffset);
  const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
  for (let k = 0; k < n; k++) {
    const e = gpsOffset + 2 + k * 12;
    if (e + 12 > tiff.length) break;
    const size = (TYPE_SIZE[u16(e + 2)] ?? 1) * u32(e + 4);
    if (size > 4) {
      const at = u32(e + 8);
      if (at + size <= tiff.length) tiff.fill(0, at, at + size); // the coordinates themselves
    }
    tiff.fill(0, e, e + 12);
  }
  // an empty GPS directory: readers see no location
  if (le) tiff.writeUInt16LE(0, gpsOffset);
  else tiff.writeUInt16BE(0, gpsOffset);
  return true;
}

// ───────────── PNG ─────────────

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);

function stripPng(src: Buffer): { bytes: Buffer; changed: boolean } {
  if (!src.subarray(0, 8).equals(PNG_SIG)) return { bytes: src, changed: false };
  const parts: Buffer[] = [PNG_SIG];
  let changed = false;
  let i = 8;
  while (i + 12 <= src.length) {
    const len = src.readUInt32BE(i);
    const type = src.toString('latin1', i + 4, i + 8);
    const end = i + 12 + len;
    if (end > src.length) return { bytes: src, changed: false };
    if (PNG_DROP.has(type)) changed = true;
    else parts.push(src.subarray(i, end));
    i = end;
    if (type === 'IEND') break;
  }
  return { bytes: changed ? Buffer.concat(parts) : src, changed };
}
