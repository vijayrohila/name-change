/**
 * End-to-end: the admin edits names, prices, GST rate and on/off of services and plans; the
 * public catalogue and new orders follow at once; old orders keep their price; a deploy's seed
 * never overwrites the admin's values.
 */
import { seedCatalogue } from '../src/catalogue/seed.js';
import { adminLogin, customerLogin, startHarness, type Harness } from './harness.js';

let h: Harness;
let admin = { cookie: '', id: '' };
let priya = '';

const patch = (path: string, body: object, cookie = admin.cookie) => h.call('PATCH', `/api/admin/catalogue/${path}`, { cookie, body });
const publicService = async (id: string) => h.call('GET', `/api/catalogue/services/${id}`);
const placeOrder = async (planCode = 'standard') =>
  (await h.call('POST', '/api/customer/orders', {
    cookie: priya,
    body: { serviceId: 'gazette', planCode, caseType: 'adult', stateCode: 'DL', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } },
  })).json();

beforeAll(async () => {
  h = await startHarness(54_338);
  await seedCatalogue(h.db);
  admin = await adminLogin(h);
  priya = await customerLogin(h, '9876543210');
});

afterAll(async () => {
  await h?.close();
});

describe('catalogue editing (admin)', () => {
  it('admin only; lists every service and plan, also the ones switched off', async () => {
    expect((await h.call('GET', '/api/admin/catalogue', { cookie: priya })).statusCode).toBe(403);
    expect((await patch('services/gazette', { basePricePaise: 500_000 }, priya)).statusCode).toBe(403);
    const list = (await h.call('GET', '/api/admin/catalogue', { cookie: admin.cookie })).json();
    const gazette = list.find((s: { id: string }) => s.id === 'gazette');
    expect(gazette.plans.map((p: { code: string }) => p.code)).toEqual(['basic', 'standard', 'premium']);
  });

  it('checks every value', async () => {
    for (const body of [{}, { pricePaise: 50 }, { pricePaise: 1.5 }, { nameEn: 'x' }, { formSchema: {} }]) {
      expect((await patch('services/gazette/plans/standard', body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await patch('services/gazette', { gstBps: 1000 })).statusCode).toBe(400);
    expect((await patch('services/gazette', { stages: [] })).statusCode).toBe(400);
    expect((await patch('services/nope', { basePricePaise: 10_000 })).json().code).toBe('SERVICE_NOT_FOUND');
    expect((await patch('services/gazette/plans/gold', { pricePaise: 10_000 })).json().code).toBe('PLAN_NOT_FOUND');
  });

  it('a new price shows at once and applies to new orders; an order placed before keeps its price', async () => {
    const before = await placeOrder();
    expect(before.price.totalPaise).toBe(825_882); // ₹6,999 + 18%
    const res = await patch('services/gazette/plans/standard', { pricePaise: 749_900, nameHi: 'स्टैंडर्ड प्लस', timelineEn: 'Published in about 40 to 55 days' });
    expect(res.json()).toEqual({ changed: true });
    const pub = (await publicService('gazette')).json();
    expect(pub.plans.find((p: { code: string }) => p.code === 'standard')).toMatchObject({ pricePaise: 749_900, name: { hi: 'स्टैंडर्ड प्लस' }, timeline: { en: 'Published in about 40 to 55 days' } });
    expect((await placeOrder()).price.totalPaise).toBe(884_882); // ₹7,499 + 18%
    const old = await h.db.order.findUniqueOrThrow({ where: { id: before.id }, select: { totalPaise: true } });
    expect(old.totalPaise).toBe(825_882);
    const audit = await h.db.auditLog.findFirstOrThrow({ where: { action: 'CATALOGUE_PLAN_UPDATED' }, select: { metadata: true } });
    expect(audit.metadata).toMatchObject({ serviceId: 'gazette', code: 'standard', changes: { pricePaise: [699_900, 749_900] } });
    expect((await patch('services/gazette/plans/standard', { pricePaise: 749_900 })).json()).toEqual({ changed: false }); // nothing new: nothing logged
    expect(await h.db.auditLog.count({ where: { action: 'CATALOGUE_PLAN_UPDATED' } })).toBe(1);
  });

  it('GST rate and texts of a service', async () => {
    expect((await patch('services/gazette', { gstBps: 500, descriptionEn: 'Complete legal name change, done online.' })).json()).toEqual({ changed: true });
    expect((await publicService('gazette')).json()).toMatchObject({ gstBps: 500, description: { en: 'Complete legal name change, done online.' } });
    expect((await placeOrder()).price.totalPaise).toBe(787_395); // ₹7,499 + 5%
    await patch('services/gazette', { gstBps: 1800 });
  });

  it('a service that is on keeps at least one plan on; switching a service off hides it and stops new orders', async () => {
    expect((await patch('services/gazette/plans/basic', { isActive: false })).statusCode).toBe(200);
    expect((await patch('services/gazette/plans/premium', { isActive: false })).statusCode).toBe(200);
    expect((await patch('services/gazette/plans/standard', { isActive: false })).json().code).toBe('LAST_ACTIVE_PLAN');
    expect((await publicService('gazette')).json().plans.map((p: { code: string }) => p.code)).toEqual(['standard']);
    expect((await h.call('POST', '/api/customer/orders', { cookie: priya, body: { serviceId: 'gazette', planCode: 'basic', caseType: 'adult', stateCode: 'DL', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } } })).statusCode).toBe(400);

    expect((await patch('services/gazette', { isActive: false })).json()).toEqual({ changed: true });
    expect((await publicService('gazette')).statusCode).toBe(404);
    expect(((await h.call('GET', '/api/catalogue/services')).json().items as { id: string }[]).some((s) => s.id === 'gazette')).toBe(false);
    expect((await h.call('POST', '/api/customer/orders', { cookie: priya, body: { serviceId: 'gazette', planCode: 'standard', caseType: 'adult', stateCode: 'DL', answers: { oldName: 'Priya Kumari', newName: 'Priya Sharma' } } })).statusCode).toBeGreaterThanOrEqual(400);
    await patch('services/gazette', { isActive: true });
    await patch('services/gazette/plans/basic', { isActive: true });
  });

  it("a deploy's seed refreshes the workflow but keeps the admin's names, prices and on/off", async () => {
    await h.db.service.update({ where: { id: 'gazette' }, data: { stages: [] } }); // pretend the stored workflow is old
    await seedCatalogue(h.db);
    const s = await h.db.service.findUniqueOrThrow({ where: { id: 'gazette' }, select: { descriptionEn: true, stages: true, plans: { orderBy: { sortOrder: 'asc' }, select: { code: true, pricePaise: true, nameHi: true, isActive: true } } } });
    expect((s.stages as unknown[]).length).toBeGreaterThan(5);
    expect(s.descriptionEn).toBe('Complete legal name change, done online.');
    expect(s.plans).toEqual([
      { code: 'basic', pricePaise: 399_900, nameHi: 'बेसिक', isActive: true },
      { code: 'standard', pricePaise: 749_900, nameHi: 'स्टैंडर्ड प्लस', isActive: true },
      { code: 'premium', pricePaise: 949_900, nameHi: 'प्रीमियम', isActive: false },
    ]);
  });
});
