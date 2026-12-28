/**
 * Health checks (pure): what the watch measured → OK / FAIL / SKIPPED per check, and which emails
 * to send. An alert goes out when a check starts failing, again every 6 hours while it still
 * fails, and a "back to normal" email when it clears. Details are technical only, never personal.
 */

export type CheckStatus = 'OK' | 'FAIL' | 'SKIPPED';
export interface Check {
  key: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface Heartbeat {
  lastOkAt: Date | null;
  lastFailAt: Date | null;
  detail: string | null;
}

export interface Facts {
  now: Date;
  /** null: the database did not answer */
  dbMs: number | null;
  serverErrors15m: number;
  failedMessages1h: number;
  queueEnabled: boolean;
  production: boolean;
  razorpay: boolean;
  heartbeats: Record<string, Heartbeat | undefined>;
  lastReconcile: { finishedAt: Date | null; status: string } | null;
  disk: { freeBytes: number; totalBytes: number } | null;
  /** ClamAV set up (CLAMAV_HOST) */
  virusScan?: boolean;
}

export const LIMITS = {
  dbSlowMs: 2_000,
  serverErrors15m: 20,
  failedMessages1h: 10,
  jobStaleMs: 26 * 3_600_000,
  diskFreeMin: 0.1,
  repeatMs: 6 * 3_600_000,
} as const;

const hours = (ms: number) => `${Math.round(ms / 3_600_000)} h`;
const ago = (now: Date, d: Date | null | undefined) => (d ? hours(now.getTime() - d.getTime()) + ' ago' : 'never');

/** A daily job is healthy if it succeeded in the last 26 hours and did not fail after that. */
function job(key: string, label: string, f: Facts, hb: Heartbeat | undefined): Check {
  const ok = hb?.lastOkAt ?? null;
  const stale = !ok || f.now.getTime() - ok.getTime() > LIMITS.jobStaleMs;
  const failedLater = !!hb?.lastFailAt && (!ok || hb.lastFailAt > ok);
  if (failedLater) return { key, label, status: 'FAIL', detail: `${label}: last run failed (${ago(f.now, hb!.lastFailAt)})${hb?.detail ? `: ${hb.detail}` : ''}` };
  if (stale) return { key, label, status: 'FAIL', detail: `${label}: no successful run in 26 h (last ${ago(f.now, ok)})` };
  return { key, label, status: 'OK', detail: `last success ${ago(f.now, ok)}` };
}

export function evaluate(f: Facts): Check[] {
  const out: Check[] = [];
  out.push(
    f.dbMs === null
      ? { key: 'database', label: 'Database', status: 'FAIL', detail: 'Database: no answer' }
      : f.dbMs > LIMITS.dbSlowMs
        ? { key: 'database', label: 'Database', status: 'FAIL', detail: `Database: slow (${f.dbMs} ms)` }
        : { key: 'database', label: 'Database', status: 'OK', detail: `${f.dbMs} ms` },
  );
  out.push(
    f.serverErrors15m >= LIMITS.serverErrors15m
      ? { key: 'server_errors', label: 'Server errors', status: 'FAIL', detail: `Server errors: ${f.serverErrors15m} in 15 min` }
      : { key: 'server_errors', label: 'Server errors', status: 'OK', detail: `${f.serverErrors15m} in 15 min` },
  );
  out.push(
    f.failedMessages1h >= LIMITS.failedMessages1h
      ? { key: 'messages', label: 'SMS and email', status: 'FAIL', detail: `SMS and email: ${f.failedMessages1h} failed in 1 h` }
      : { key: 'messages', label: 'SMS and email', status: 'OK', detail: `${f.failedMessages1h} failed in 1 h` },
  );

  if (!f.queueEnabled) out.push({ key: 'retention', label: 'Nightly clean-up', status: 'SKIPPED', detail: 'background queue is off' });
  else out.push(job('retention', 'Nightly clean-up', f, f.heartbeats['retention']));

  if (!f.queueEnabled || !f.razorpay) out.push({ key: 'reconcile', label: 'Payment check', status: 'SKIPPED', detail: 'Razorpay or the queue is off' });
  else {
    const r = f.lastReconcile;
    out.push(
      job('reconcile', 'Payment check', f, {
        lastOkAt: r && r.status !== 'FAILED' && r.status !== 'RUNNING' ? r.finishedAt : null,
        lastFailAt: r?.status === 'FAILED' ? r.finishedAt : null,
        detail: null,
      }),
    );
  }

  if (!f.production) out.push({ key: 'backup', label: 'Database backup', status: 'SKIPPED', detail: 'only checked on the server' });
  else out.push(job('backup', 'Database backup', f, f.heartbeats['backup']));

  // Not an alert (switching it on needs a bigger server), but always visible to the team.
  out.push(
    f.virusScan
      ? { key: 'virus_scan', label: 'Virus scan of uploads', status: 'OK', detail: 'on (ClamAV)' }
      : { key: 'virus_scan', label: 'Virus scan of uploads', status: 'SKIPPED', detail: 'off: uploads are type-checked but not scanned (set CLAMAV_HOST)' },
  );

  if (!f.disk || f.disk.totalBytes <= 0) out.push({ key: 'disk', label: 'Disk space', status: 'SKIPPED', detail: 'not measurable here' });
  else {
    const free = f.disk.freeBytes / f.disk.totalBytes;
    const gb = (b: number) => (b / 1024 ** 3).toFixed(1);
    out.push({
      key: 'disk',
      label: 'Disk space',
      status: free < LIMITS.diskFreeMin ? 'FAIL' : 'OK',
      detail: `${free < LIMITS.diskFreeMin ? 'Disk space: ' : ''}${gb(f.disk.freeBytes)} GB free of ${gb(f.disk.totalBytes)} GB (${Math.round(free * 100)}%)`,
    });
  }
  return out;
}

export interface AlertState {
  firing: boolean;
  lastSentAt: Date | null;
}
export interface AlertDecision {
  key: string;
  kind: 'ALERT' | 'RESOLVED';
  detail: string;
}

/** Which emails to send now, given the checks and what was sent before. */
export function decideAlerts(checks: Check[], state: Map<string, AlertState>, now: Date): AlertDecision[] {
  const out: AlertDecision[] = [];
  for (const c of checks) {
    const s = state.get(c.key);
    if (c.status === 'FAIL') {
      const due = !s?.firing || !s.lastSentAt || now.getTime() - s.lastSentAt.getTime() >= LIMITS.repeatMs;
      if (due) out.push({ key: c.key, kind: 'ALERT', detail: c.detail });
    } else if (c.status === 'OK' && s?.firing) {
      out.push({ key: c.key, kind: 'RESOLVED', detail: `${c.label}: back to normal (${c.detail})` });
    }
  }
  return out;
}
