import { decideAlerts, evaluate, LIMITS, type AlertState, type Facts } from './checks.js';
import { recordServerError, resetServerErrors, serverErrorsInWindow } from './error-counter.js';

const NOW = new Date('2026-12-28T06:00:00Z');
const h = (hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * 3_600_000);
const healthy = (over: Partial<Facts> = {}): Facts => ({
  now: NOW,
  dbMs: 4,
  serverErrors15m: 0,
  failedMessages1h: 0,
  queueEnabled: true,
  production: true,
  razorpay: true,
  heartbeats: { retention: { lastOkAt: h(3), lastFailAt: null, detail: null }, backup: { lastOkAt: h(2), lastFailAt: h(30), detail: '2026-12-28' } },
  lastReconcile: { finishedAt: h(2), status: 'ISSUES' },
  disk: { freeBytes: 30 * 1024 ** 3, totalBytes: 60 * 1024 ** 3 },
  ...over,
});
const statusOf = (f: Facts) => Object.fromEntries(evaluate(f).map((c) => [c.key, c.status]));

describe('health checks', () => {
  it('a healthy server is all OK (payment findings are not a system failure)', () => {
    expect(statusOf(healthy({ virusScan: true }))).toEqual({ database: 'OK', server_errors: 'OK', messages: 'OK', retention: 'OK', reconcile: 'OK', backup: 'OK', virus_scan: 'OK', disk: 'OK' });
    expect(statusOf(healthy())['virus_scan']).toBe('SKIPPED'); // off is shown, not alerted
  });

  it('each problem fails its own check, with a plain explanation', () => {
    const f = healthy({
      dbMs: null,
      serverErrors15m: LIMITS.serverErrors15m,
      failedMessages1h: 12,
      heartbeats: { retention: { lastOkAt: h(30), lastFailAt: null, detail: null }, backup: { lastOkAt: h(20), lastFailAt: h(1), detail: 'upload failed' } },
      lastReconcile: { finishedAt: h(1), status: 'FAILED' },
      disk: { freeBytes: 5 * 1024 ** 3, totalBytes: 60 * 1024 ** 3 },
    });
    const checks = evaluate(f);
    expect(checks.filter((c) => c.key !== 'virus_scan').every((c) => c.status === 'FAIL')).toBe(true);
    const d = Object.fromEntries(checks.map((c) => [c.key, c.detail]));
    expect(d['database']).toBe('Database: no answer');
    expect(d['retention']).toMatch(/no successful run in 26 h \(last 30 h ago\)/);
    expect(d['backup']).toMatch(/last run failed \(1 h ago\): upload failed/);
    expect(d['disk']).toMatch(/^Disk space: 5\.0 GB free of 60\.0 GB \(8%\)$/);
  });

  it('a slow database fails; a job that never ran fails; things that are off are skipped', () => {
    expect(statusOf(healthy({ dbMs: 2_500 }))['database']).toBe('FAIL');
    expect(statusOf(healthy({ heartbeats: {} }))).toMatchObject({ retention: 'FAIL', backup: 'FAIL' });
    expect(statusOf(healthy({ queueEnabled: false, production: false, razorpay: false, disk: null }))).toMatchObject({ retention: 'SKIPPED', reconcile: 'SKIPPED', backup: 'SKIPPED', disk: 'SKIPPED' });
  });

  it('alerts once, repeats after 6 hours, and says when it is back to normal', () => {
    const failing = evaluate(healthy({ dbMs: null }));
    const none = new Map<string, AlertState>();
    expect(decideAlerts(failing, none, NOW)).toEqual([{ key: 'database', kind: 'ALERT', detail: 'Database: no answer' }]);
    const sent = new Map<string, AlertState>([['database', { firing: true, lastSentAt: h(1) }]]);
    expect(decideAlerts(failing, sent, NOW)).toEqual([]);
    expect(decideAlerts(failing, new Map([['database', { firing: true, lastSentAt: h(6) }]]), NOW)).toHaveLength(1);
    expect(decideAlerts(evaluate(healthy()), sent, NOW)).toEqual([{ key: 'database', kind: 'RESOLVED', detail: 'Database: back to normal (4 ms)' }]);
    expect(decideAlerts(evaluate(healthy()), none, NOW)).toEqual([]);
  });

  it('counts server errors of the last 15 minutes only', () => {
    resetServerErrors();
    const t = NOW.getTime();
    recordServerError(t - 20 * 60_000);
    recordServerError(t - 5 * 60_000);
    recordServerError(t - 1_000);
    expect(serverErrorsInWindow(t)).toBe(2);
    resetServerErrors();
  });
});
