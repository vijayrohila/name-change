/**
 * Unexpected server errors (HTTP 500) in the last minutes, counted in memory by the exception
 * filter and read by the health watch. One API process on our server, so a process-wide counter is
 * enough; it starts from zero after a restart.
 */
const WINDOW_MS = 15 * 60_000;
const MAX_KEPT = 10_000;
const times: number[] = [];

export function recordServerError(now = Date.now()): void {
  times.push(now);
  if (times.length > MAX_KEPT) times.splice(0, times.length - MAX_KEPT);
}

export function serverErrorsInWindow(now = Date.now(), windowMs = WINDOW_MS): number {
  while (times.length && times[0]! < now - WINDOW_MS) times.shift();
  return times.filter((t) => t >= now - windowMs).length;
}

/** Tests only. */
export function resetServerErrors(): void {
  times.length = 0;
}
