import { S3Client } from '@aws-sdk/client-s3';
import {
  buildFormValidator,
  computePrice,
  documentsForCase,
  MAX_DOCUMENT_BYTES,
  serviceConfigSchema,
  stagesForPlan,
  type FormField,
} from '@naamsaathi/shared';
import { CATALOGUE } from '../catalogue/catalogue.data.js';
import { loadEnv } from '../config/env.js';
import { sniffDocumentType } from '../storage/file-type.js';
import { StorageNotConfiguredError } from '../storage/object-storage.js';
import { S3Storage } from '../storage/s3.storage.js';
import { stageDone } from './progress.js';

const service = (id: string) => {
  const s = CATALOGUE.find((x) => x.id === id)!;
  return { ...s, config: serviceConfigSchema.parse(s.config) };
};

describe('catalogue data', () => {
  it('has 10 services and every config passes the shared schema', () => {
    expect(CATALOGUE).toHaveLength(10);
    for (const s of CATALOGUE) expect(serviceConfigSchema.safeParse(s.config).success, s.id).toBe(true);
    expect(new Set(CATALOGUE.map((s) => s.id)).size).toBe(10);
  });

  it('refuses a broken config (unknown case type, first stage not payment)', () => {
    const g = service('gazette').config;
    expect(serviceConfigSchema.safeParse({ ...g, documents: [{ key: 'x', label: { en: 'x', hi: 'x' }, caseTypes: ['nope'] }] }).success).toBe(false);
    expect(serviceConfigSchema.safeParse({ ...g, stages: g.stages.slice(1) }).success).toBe(false);
  });

  it('gives each plan and case type the right stages and checklist', () => {
    const g = service('gazette').config;
    expect(stagesForPlan(g.stages, 'basic').map((s) => s.key)).toEqual([
      'PAID', 'DOCS_UPLOADED', 'DOCS_VERIFIED', 'DRAFT_APPROVED', 'AFFIDAVIT_NOTARISED', 'NEWSPAPER_PUBLISHED', 'FILE_DISPATCHED',
    ]);
    expect(stagesForPlan(g.stages, 'premium').at(-1)!.key).toBe('GAZETTE_PUBLISHED');
    expect(documentsForCase(g.documents, 'marriage').map((d) => d.key)).toEqual([
      'id_proof_old_name', 'photos', 'address_proof', 'marriage_certificate', 'spouse_id',
    ]);
    expect(documentsForCase(g.documents, 'adult')).toHaveLength(3);
  });
});

describe('computePrice (integer paise)', () => {
  it('adds 18% GST on our fee only', () => {
    expect(computePrice({ unitPricePaise: 699_900, gstBps: 1800, rules: null, answers: {} })).toEqual({
      unitPricePaise: 699_900, units: 1, servicePaise: 699_900, gstPaise: 125_982, govtFeePaise: null, totalPaise: 825_882,
    });
  });

  it('multiplies by quantity and adds the stamp value as a government fee without GST', () => {
    const e = service('estamp').config;
    const p = computePrice({ unitPricePaise: 14_900, gstBps: 1800, rules: e.pricingRules, answers: { stampValue: '100', quantity: '2' } });
    expect(p).toMatchObject({ units: 2, servicePaise: 29_800, gstPaise: 5_364, govtFeePaise: 20_000, totalPaise: 55_164 });
  });

  it('counts a multiselect as the quantity and rejects too many', () => {
    const rules = service('id-update').config.pricingRules;
    expect(computePrice({ unitPricePaise: 79_900, gstBps: 1800, rules, answers: { ids: ['pan', 'passport'] } }).servicePaise).toBe(159_800);
    expect(() => computePrice({ unitPricePaise: 1, gstBps: 0, rules: { ...rules!, maxUnits: 1 }, answers: { ids: ['pan', 'passport'] } })).toThrow();
  });

  it('rounds GST to the nearest paisa', () => {
    expect(computePrice({ unitPricePaise: 333, gstBps: 1800, rules: null, answers: {} }).gstPaise).toBe(60); // 59.94
  });
});

describe('buildFormValidator', () => {
  const fields = service('gazette').config.formSchema.fields as FormField[];
  const v = buildFormValidator(fields);

  it('accepts Gazette-safe names and tidies spaces', () => {
    expect(v.parse({ oldName: '  Priya   Kumari ', newName: 'Priya Sharma' })).toEqual({ oldName: 'Priya Kumari', newName: 'Priya Sharma' });
  });

  it('rejects digits, symbols, unknown fields and an unchanged name', () => {
    expect(v.safeParse({ oldName: 'Priya K.', newName: 'Priya Sharma' }).success).toBe(false);
    expect(v.safeParse({ oldName: 'Priya Kumari', newName: 'Priya Sharma', price: 1 }).success).toBe(false);
    const same = v.safeParse({ oldName: 'Priya Kumari', newName: 'PRIYA KUMARI' });
    expect(same.success).toBe(false);
    expect(same.error!.issues[0]!.path).toEqual(['newName']);
  });

  it('checks selects and numbers', () => {
    const rent = buildFormValidator(service('rent').config.formSchema.fields as FormField[]);
    const ok = { landlordName: 'A B', tenantName: 'C D', monthlyRent: 15000, deposit: 30000, duration: '11', propertyAddress: 'Flat 1, Delhi' };
    expect(rent.safeParse(ok).success).toBe(true);
    expect(rent.safeParse({ ...ok, duration: '13' }).success).toBe(false);
    expect(rent.safeParse({ ...ok, monthlyRent: -1 }).success).toBe(false);
    expect(rent.safeParse({ ...ok, monthlyRent: 1.5 }).success).toBe(false);
  });
});

describe('sniffDocumentType (magic bytes)', () => {
  it('knows PDF, PNG and JPEG by their first bytes', () => {
    expect(sniffDocumentType(Buffer.from('%PDF-1.7\n...'))).toBe('application/pdf');
    expect(sniffDocumentType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(sniffDocumentType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe('image/jpeg');
  });

  it('refuses everything else, whatever its name says', () => {
    expect(sniffDocumentType(Buffer.from('MZ\x90\x00'))).toBeNull(); // Windows .exe
    expect(sniffDocumentType(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
    expect(sniffDocumentType(Buffer.from('<html>'))).toBeNull();
    expect(sniffDocumentType(Buffer.alloc(0))).toBeNull();
  });
});

describe('stageDone', () => {
  const required = documentsForCase(service('gazette').config.documents, 'adult');
  const docs = (s: 'UNDER_REVIEW' | 'VERIFIED' | 'REJECTED') => new Map(required.map((d) => [d.key, s]));
  const p = (documents: Map<string, string>, approvedDrafts: string[] = []) =>
    ({ required, documents, approvedDrafts: new Set(approvedDrafts) }) as Parameters<typeof stageDone>[1];

  it('documents: every required item uploaded and not rejected', () => {
    expect(stageDone({ needs: 'documents' }, p(docs('UNDER_REVIEW')))).toBe(true);
    expect(stageDone({ needs: 'documents' }, p(new Map([...docs('UNDER_REVIEW'), ['photos', 'REJECTED']])))).toBe(false);
    expect(stageDone({ needs: 'documents' }, p(new Map()))).toBe(false);
  });

  it('verification: every required item verified', () => {
    expect(stageDone({ needs: 'verification' }, p(docs('VERIFIED')))).toBe(true);
    expect(stageDone({ needs: 'verification' }, p(docs('UNDER_REVIEW')))).toBe(false);
  });

  it('approval: every draft of the stage approved', () => {
    const stage = service('gazette').config.stages.find((s) => s.needs === 'approval')!;
    expect(stage.drafts!.map((d) => d.key)).toEqual(['affidavit', 'newspaper_ad']);
    expect(stageDone(stage, p(docs('VERIFIED'), ['affidavit']))).toBe(false);
    expect(stageDone(stage, p(docs('VERIFIED'), ['affidavit', 'newspaper_ad']))).toBe(true);
  });

  it('never moves payment or manual stages', () => {
    expect(stageDone({ needs: 'payment' }, p(docs('VERIFIED')))).toBe(false);
    expect(stageDone({}, p(docs('VERIFIED')))).toBe(false);
  });
});

describe('S3Storage (signing only, no network)', () => {
  const client = new S3Client({
    region: 'ap-south-1',
    credentials: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret' },
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
  const s3 = new S3Storage(client, 'naamsaathi-documents');

  it('signs an upload form that S3 limits to one key, one type and 5 MB', async () => {
    const up = await s3.presignUpload({ key: 'incoming/0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee', contentType: 'application/pdf', maxBytes: MAX_DOCUMENT_BYTES, expiresSeconds: 300 });
    expect(up.url).toContain('naamsaathi-documents');
    expect(up.fields['key']).toBe('incoming/0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee');
    const policy = JSON.parse(Buffer.from(up.fields['Policy']!, 'base64').toString('utf8'));
    expect(policy.conditions).toContainEqual(['content-length-range', 1, MAX_DOCUMENT_BYTES]);
    expect(policy.conditions).toContainEqual(['eq', '$Content-Type', 'application/pdf']);
    expect(new Date(policy.expiration).getTime() - Date.now()).toBeLessThanOrEqual(300_000);
  });

  it('signs a 5-minute download that always downloads', async () => {
    const url = new URL(await s3.presignDownload({ key: 'docs/abc/def', fileName: 'NS-1001-photos-r1.jpg', contentType: 'image/jpeg', expiresSeconds: 300 }));
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('response-content-disposition')).toBe('attachment; filename="NS-1001-photos-r1.jpg"');
    expect(url.searchParams.get('response-cache-control')).toBe('private, no-store');
  });

  it('refuses keys it did not make', async () => {
    await expect(s3.read('../secrets', 10)).rejects.toThrow('Unsafe object key');
    await expect(s3.delete('Docs/A B')).rejects.toThrow('Unsafe object key');
  });

  it('without a bucket, every call says storage is not configured', async () => {
    const env = loadEnv({
      NODE_ENV: 'development', WEB_URL: 'http://a.test', ADMIN_URL: 'http://b.test', LAWYER_URL: 'http://c.test', DATABASE_URL: 'postgresql://x',
      DATA_KEY_B64: Buffer.alloc(32, 1).toString('base64'), BLIND_INDEX_KEY_B64: Buffer.alloc(32, 2).toString('base64'), JWT_ACCESS_SECRET: 'x'.repeat(32),
    });
    await expect(S3Storage.fromEnv(env).read('docs/a', 1)).rejects.toBeInstanceOf(StorageNotConfiguredError);
  });
});
