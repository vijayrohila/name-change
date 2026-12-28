import { ObjectExistsError, ObjectStorage, ObjectTooLargeError, type PresignedUpload } from '../src/storage/object-storage.js';

/** S3 stand-in for tests. `browserUpload` plays the part of the browser posting the pre-signed form. */
export class MemoryStorage extends ObjectStorage {
  readonly objects = new Map<string, Buffer>();
  readonly policies = new Map<string, { contentType: string; maxBytes: number }>();
  readonly downloads: { key: string; fileName: string; expiresSeconds: number }[] = [];

  async presignUpload(args: { key: string; contentType: string; maxBytes: number; expiresSeconds: number }): Promise<PresignedUpload> {
    this.policies.set(args.key, { contentType: args.contentType, maxBytes: args.maxBytes });
    return { url: 'https://s3.test/bucket', fields: { key: args.key, 'Content-Type': args.contentType } };
  }

  /** Enforces the same limits S3 enforces from the signed policy. */
  browserUpload(upload: PresignedUpload, bytes: Buffer): void {
    const key = upload.fields['key']!;
    const policy = this.policies.get(key);
    if (!policy) throw new Error('no policy for this key');
    if (bytes.byteLength < 1 || bytes.byteLength > policy.maxBytes) throw new Error('EntityTooLarge');
    this.objects.set(key, bytes);
  }

  async read(key: string, maxBytes: number): Promise<Buffer | null> {
    const b = this.objects.get(key);
    if (!b) return null;
    if (b.byteLength > maxBytes) throw new ObjectTooLargeError();
    return b;
  }

  async put(key: string, bytes: Buffer, _contentType?: string, opts: { onlyIfNew?: boolean } = {}): Promise<void> {
    if (opts.onlyIfNew && this.objects.has(key)) throw new ObjectExistsError();
    this.objects.set(key, Buffer.from(bytes));
  }

  async move(from: string, to: string): Promise<void> {
    const b = this.objects.get(from);
    if (!b) throw new Error('NoSuchKey');
    this.objects.set(to, b);
    this.objects.delete(from);
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async presignDownload(args: { key: string; fileName: string; contentType: string; expiresSeconds: number }): Promise<string> {
    this.downloads.push(args);
    return `https://s3.test/bucket/${args.key}?name=${encodeURIComponent(args.fileName)}&expires=${args.expiresSeconds}`;
  }
}
