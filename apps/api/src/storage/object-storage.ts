/**
 * Where customer files live. The only real implementation is private S3 (s3.storage.ts);
 * tests use an in-memory one. Files never touch the API server's disk (docs/STANDARDS.md 1.1).
 */
export interface PresignedUpload {
  /** the browser POSTs a multipart form to this URL ... */
  url: string;
  /** ... with these fields first, then the file as the last field, named "file" */
  fields: Record<string, string>;
}

export class ObjectTooLargeError extends Error {
  constructor() {
    super('Object is larger than allowed');
  }
}

/** A write with onlyIfNew found the key already taken (an upload token used a second time). */
export class ObjectExistsError extends Error {
  constructor() {
    super('The object already exists');
    this.name = 'ObjectExistsError';
  }
}

export class StorageNotConfiguredError extends Error {
  constructor() {
    super('File storage is not configured (S3_DOCUMENTS_BUCKET)');
  }
}

/** Abstract class (not an interface) so Nest can use it as the injection token. */
export abstract class ObjectStorage {
  /** A form upload that S3 itself limits to one key, one content type and 1..maxBytes bytes. */
  abstract presignUpload(args: { key: string; contentType: string; maxBytes: number; expiresSeconds: number }): Promise<PresignedUpload>;

  /** The whole object, or null when it does not exist. Throws ObjectTooLargeError above maxBytes. */
  abstract read(key: string, maxBytes: number): Promise<Buffer | null>;

  /** Write bytes to a key (used for files we cleaned, e.g. location data removed from a photo). */
  /** With onlyIfNew, an existing key is never overwritten (throws ObjectExistsError instead). */
  abstract put(key: string, bytes: Buffer, contentType: string, opts?: { onlyIfNew?: boolean }): Promise<void>;

  /** Copy to a new key, then delete the old one. */
  abstract move(from: string, to: string): Promise<void>;

  abstract delete(key: string): Promise<void>;

  /** A short-lived download link that always downloads (never renders inline in our origin). */
  abstract presignDownload(args: { key: string; fileName: string; contentType: string; expiresSeconds: number }): Promise<string>;
}
