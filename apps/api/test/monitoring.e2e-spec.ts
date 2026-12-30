/** End-to-end: the System page data, the health watch's emails, and job heartbeats. */
import { MonitoringService } from '../src/monitoring/monitoring.js';
import { RetentionService } from '../src/privacy/retention.service.js';
import { adminLogin, customerLogin, startHarness, type Harness } from './harness.js';

let h: Harness;
let admin = { cookie: '', id: '' };
let watch: MonitoringService;

beforeAll(async () => {
  h = await startHarness(54_340);
  admin = await adminLogin(h);
  watch = h.app.get(MonitoringService);
});

afterAll(async () => {
  await h?.close();
});

describe('database sessions', () => {
  it('every pooled connection runs in UTC (set before its first query)', async () => {
    // several at once, so the pool opens new connections
    const zones = await Promise.all(Array.from({ length: 5 }, () => h.db.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`));
    expect(zones.map((r) => r[0]?.tz)).toEqual(Array(5).fill('UTC'));
  });
});

describe('system health', () => {
  it('admin only; the checks show without sending anything', async () => {
    const priya = await customerLogin(h, '9876543210');
    expect((await h.call('GET', '/api/admin/system', { cookie: priya })).statusCode).toBe(403);
    const s = (await h.call('GET', '/api/admin/system', { cookie: admin.cookie })).json();
    const byKey = Object.fromEntries((s.checks as { key: string; status: string }[]).map((c) => [c.key, c.status]));
    expect(byKey).toMatchObject({ database: 'OK', server_errors: 'OK', messages: 'OK', retention: 'SKIPPED', backup: 'SKIPPED' });
    expect(await h.db.systemAlert.count()).toBe(0);
  });

  it('failing message deliveries email every admin once; when they stop, a "back to normal" email follows', async () => {
    const base = { channel: 'SMS' as const, template: 'ORDER_UPDATE', status: 'FAILED' as const };
    await h.db.notificationLog.createMany({ data: Array.from({ length: 12 }, () => base) });
    h.updates.length = 0;
    const first = await watch.watch();
    expect(first.sent).toEqual([{ key: 'messages', kind: 'ALERT', detail: 'SMS and email: 12 failed in 1 h' }]);
    expect(h.updates).toEqual([[admin.id, 'SYSTEM_ALERT', { kind: 'detail', id: 'SMS and email: 12 failed in 1 h' }]]);
    expect((await watch.watch()).sent).toEqual([]); // still failing: no second email within 6 hours

    await h.db.notificationLog.updateMany({ where: { status: 'FAILED' }, data: { createdAt: new Date(Date.now() - 2 * 3_600_000) } });
    const after = await watch.watch();
    expect(after.sent).toEqual([{ key: 'messages', kind: 'RESOLVED', detail: 'SMS and email: back to normal (0 failed in 1 h)' }]);
    expect(await h.db.systemAlert.findUniqueOrThrow({ where: { key: 'messages' }, select: { firing: true } })).toEqual({ firing: false });
  });

  it('the nightly clean-up records a heartbeat; the backup heartbeat statement works as the script sends it', async () => {
    await h.app.get(RetentionService).run();
    const hb = await h.db.systemHeartbeat.findUniqueOrThrow({ where: { key: 'retention' } });
    expect(hb.lastOkAt).toBeInstanceOf(Date);
    expect(hb.detail).toMatch(/^unpaid orders closed \d+, documents \d+, finished papers \d+, sessions \d+$/);
    // the same SQL as infra/backup-db.sh (psql fills :'note' with a quoted literal)
    const note = "2026-12-28T033000Z it's fine";
    await h.db.$executeRaw`INSERT INTO system_heartbeats (key, last_ok_at, detail) VALUES ('backup', now(), ${note}) ON CONFLICT (key) DO UPDATE SET last_ok_at = now(), detail = EXCLUDED.detail`;
    await h.db.$executeRaw`INSERT INTO system_heartbeats (key, last_fail_at, detail) VALUES ('backup', now(), ${'stopped'}) ON CONFLICT (key) DO UPDATE SET last_fail_at = now(), detail = EXCLUDED.detail`;
    const b = await h.db.systemHeartbeat.findUniqueOrThrow({ where: { key: 'backup' } });
    expect(b.lastOkAt && b.lastFailAt).toBeTruthy();
    // written by the database clock, read back as the same instant (no time-zone shift)
    expect(Math.abs(b.lastOkAt!.getTime() - Date.now())).toBeLessThan(60_000);
    expect(Math.abs(hb.lastOkAt!.getTime() - Date.now())).toBeLessThan(60_000);
    const s = (await h.call('GET', '/api/admin/system', { cookie: admin.cookie })).json();
    expect(s.heartbeats.backup.detail).toBe('stopped');
  });
});
