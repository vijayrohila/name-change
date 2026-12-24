import type { DocumentMimeType } from '@naamsaathi/shared';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const PDF = Buffer.from('%PDF-', 'ascii');

/**
 * The real type of a file from its first bytes ("magic bytes"), never from its name or the
 * type the browser claims (docs/STANDARDS.md 1.4). Returns null for anything we do not accept.
 */
export function sniffDocumentType(bytes: Uint8Array): DocumentMimeType | null {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 16));
  if (b.subarray(0, PNG.length).equals(PNG)) return 'image/png';
  if (b.subarray(0, JPEG.length).equals(JPEG)) return 'image/jpeg';
  if (b.subarray(0, PDF.length).equals(PDF)) return 'application/pdf';
  return null;
}

export const EXTENSION: Record<DocumentMimeType, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};
