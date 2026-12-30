import { BadRequestException, ConflictException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { DOCUMENT_MIME_TYPES, MAX_DOCUMENT_BYTES, type DocumentMimeType } from '@naamsaathi/shared';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ENV, type Env } from '../config/env.js';
import { AAD, CryptoService } from '../core/crypto.service.js';
import { ClamAvScanner, ScannerUnavailableError } from './clamav.js';
import { stripImageMetadata } from './metadata.js';
import { sniffDocumentType } from './file-type.js';
import { ObjectStorage, ObjectTooLargeError, ObjectExistsError } from './object-storage.js';

/** The browser has this long to start the S3 upload ... */
const UPLOAD_POLICY_SECONDS = 300;
/** ... and this long to tell us it finished. */
const UPLOAD_TOKEN_MS = 15 * 60_000;

/** Where accepted files live, per order: customer documents, and the lawyer's finished papers ("tasks"). */
const FINAL_PREFIX = { doc: 'docs', task: 'tasks' } as const;
export type UploadScope = keyof typeof FINAL_PREFIX;

/** What the encrypted upload token carries. Encrypted (not just signed), so the file name stays private. */
const tokenSchema = z.strictObject({
  v: z.literal(2),
  s: z.enum(['doc', 'task']), // what the upload is for
  o: z.uuid(), // the order
  u: z.uuid(), // who uploads
  k: z.string().max(40), // checklist item (doc); kind of finished paper (task)
  r: z.uuid(), // random part of the object key
  m: z.enum(DOCUMENT_MIME_TYPES),
  n: z.string().max(150), // original file name
  x: z.number().int(), // expiry, ms epoch
});
export type UploadToken = z.infer<typeof tokenSchema>;

export interface ReceivedFile {
  key: string;
  mimeType: DocumentMimeType;
  sizeBytes: number;
  sha256: Uint8Array<ArrayBuffer>;
  fileName: string;
}

const bad = (code: string, message: string) => new BadRequestException({ code, message });

/**
 * The upload flow shared by customer documents and lawyer work:
 *  1. begin(): a pre-signed S3 POST form for incoming/<random> (S3 enforces 1 byte–5 MB and the
 *     type) plus an encrypted token tying it to one user and one order/task;
 *  2. the browser posts the file to S3;
 *  3. receive(): read it back, check its REAL type from its first bytes, scan it for viruses (when
 *     clamd is set up), strip personal metadata from photos, hash what is kept and write those
 *     exact bytes to the final place, once (a second use of the token is refused). A wrong or
 *     unsafe file is deleted at once; incoming/ is emptied by S3 after a day.
 */
@Injectable()
export class UploadFlow {
  private readonly log = new Logger(UploadFlow.name);

  private readonly scanner: ClamAvScanner | null;

  constructor(
    private readonly crypto: CryptoService,
    private readonly storage: ObjectStorage,
    @Inject(ENV) env: Env,
  ) {
    this.scanner = env.CLAMAV_HOST ? new ClamAvScanner(env.CLAMAV_HOST, env.CLAMAV_PORT) : null;
    if (!this.scanner && env.NODE_ENV === 'production') {
      this.log.warn('Virus scan is OFF: uploads are type-checked but not scanned. Set CLAMAV_HOST to switch it on.');
    }
  }

  async begin(a: { scope: UploadScope; refId: string; userId: string; key: string; mimeType: DocumentMimeType; fileName: string }) {
    const random = randomUUID();
    const expiresAt = Date.now() + UPLOAD_TOKEN_MS;
    const upload = await this.storage.presignUpload({
      key: `incoming/${random}`,
      contentType: a.mimeType,
      maxBytes: MAX_DOCUMENT_BYTES,
      expiresSeconds: UPLOAD_POLICY_SECONDS,
    });
    const token: UploadToken = { v: 2, s: a.scope, o: a.refId, u: a.userId, k: a.key, r: random, m: a.mimeType, n: a.fileName, x: expiresAt };
    return {
      upload,
      uploadToken: Buffer.from(this.crypto.encryptJson(token, AAD.uploadToken)).toString('base64url'),
      maxBytes: MAX_DOCUMENT_BYTES,
      expiresAt: new Date(expiresAt),
    };
  }

  /** Decrypts and checks the token belongs to this user, scope and order/task, and is not expired. */
  open(uploadToken: string, expect: { scope: UploadScope; refId: string; userId: string }): UploadToken {
    let t: UploadToken;
    try {
      t = tokenSchema.parse(this.crypto.decryptJson(Buffer.from(uploadToken, 'base64url'), AAD.uploadToken));
    } catch {
      throw bad('INVALID_UPLOAD_TOKEN', 'This upload link is not valid. Please upload the file again.');
    }
    if (t.s !== expect.scope || t.o !== expect.refId || t.u !== expect.userId) {
      throw bad('INVALID_UPLOAD_TOKEN', 'This upload does not belong here.');
    }
    if (t.x < Date.now()) throw bad('UPLOAD_EXPIRED', 'The upload took too long. Please upload the file again.');
    return t;
  }

  /** Reads the uploaded file back from S3, checks it and moves it to its final key. */
  async receive(t: UploadToken): Promise<ReceivedFile> {
    const incoming = `incoming/${t.r}`;
    let bytes: Buffer | null;
    try {
      bytes = await this.storage.read(incoming, MAX_DOCUMENT_BYTES);
    } catch (e) {
      if (e instanceof ObjectTooLargeError) {
        await this.storage.delete(incoming);
        throw bad('FILE_TOO_LARGE', 'The file is larger than 5 MB.');
      }
      throw e;
    }
    if (!bytes) throw bad('UPLOAD_NOT_FOUND', 'We did not receive the file. Please upload it again.');
    const realType = sniffDocumentType(bytes);
    if (!realType || realType !== t.m) {
      await this.storage.delete(incoming);
      throw bad('FILE_TYPE_NOT_ALLOWED', 'Only JPG, PNG or PDF files can be uploaded.');
    }

    // Virus scan (when clamd is configured). Fail closed: no scan, no file.
    if (this.scanner) {
      let result;
      try {
        result = await this.scanner.scan(bytes);
      } catch (e) {
        await this.storage.delete(incoming);
        this.log.error(`Upload refused: ${e instanceof ScannerUnavailableError ? e.message : 'scanner error'}`);
        throw new ServiceUnavailableException({ code: 'SCAN_UNAVAILABLE', message: 'We cannot check files right now. Please try again in a few minutes.' });
      }
      if (!result.clean) {
        await this.storage.delete(incoming);
        this.log.warn(`Upload refused: malware signature ${result.signature} (${t.s})`);
        throw bad('FILE_INFECTED', 'This file looks unsafe and was not accepted. Please upload a clean copy.');
      }
    }

    // Personal metadata out (photo location, comments); the cleaned file is what we keep.
    const cleaned = stripImageMetadata(bytes, realType);
    const key = `${FINAL_PREFIX[t.s]}/${t.o}/${t.r}`;
    // Store exactly the bytes that were checked (never copy incoming/, which the browser could
    // replace after the checks), and only if this key is new: an upload token works once, and a
    // saved file is never overwritten.
    try {
      await this.storage.put(key, cleaned.bytes, realType, { onlyIfNew: true });
    } catch (e) {
      if (e instanceof ObjectExistsError) throw new ConflictException({ code: 'UPLOAD_ALREADY_USED', message: 'This upload was already saved. To send another file, upload it again.' });
      throw e;
    }
    await this.storage.delete(incoming);
    const kept = cleaned.bytes;
    return { key, mimeType: realType, sizeBytes: kept.byteLength, sha256: new Uint8Array(createHash('sha256').update(kept).digest()), fileName: t.n };
  }

  /** After the database refused the file: remove it again (best effort). */
  async discard(key: string): Promise<void> {
    await this.storage.delete(key).catch(() => this.log.error('Could not remove an unsaved upload'));
  }
}
