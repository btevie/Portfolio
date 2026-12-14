import { getDb, transaction } from "./db";

/** Sliding-window counters in SQLite. Each call runs without an await, so a check and its count cannot be split by another request. */
const MAX_STRIKE_MS = 4 * 3_600_000, QUIET_MS = 24 * 3_600_000;

const used = (key: string, now: number) => (getDb().prepare("SELECT COUNT(*) AS n FROM rate_events WHERE key = ? AND expires_at > ?").get(key, now) as { n: number }).n;
const lockedUntil = (key: string) => (getDb().prepare("SELECT until FROM lockouts WHERE key = ?").get(key) as { until: number } | undefined)?.until ?? 0;

/** True when `limit` is already used up, or a lockout is still running. Counts nothing. */
export function blocked(key: string, limit: number): boolean {
  const now = Date.now();
  return lockedUntil(key) > now || used(key, now) >= limit;
}
/** Counts one. Returns false, counting nothing, once `limit` hits inside `windowMs` have been used. */
export function hit(key: string, limit: number, windowMs: number): boolean {
  // One write transaction, so a second server process on the same file cannot count in between.
  return transaction(() => {
    if (blocked(key, limit)) return false;
    const now = Date.now();
    getDb().prepare("INSERT INTO rate_events (key, at, expires_at) VALUES (?, ?, ?)").run(key, now, now + windowMs);
    return true;
  });
}
/**
 * Progressive backoff: each time a key's limit is filled by failures, it stays shut for twice as long as the time before
 * (one window, then two, then four ..., at most four hours). A day without trouble, or a success, forgets the strikes.
 */
export function strike(key: string, limit: number, windowMs: number): void {
  const db = getDb(), now = Date.now();
  if (used(key, now) < limit || lockedUntil(key) > now) return;
  const row = db.prepare("SELECT strikes, until FROM lockouts WHERE key = ?").get(key) as { strikes: number; until: number } | undefined;
  const strikes = row && row.until + QUIET_MS > now ? row.strikes + 1 : 1;
  db.prepare("INSERT OR REPLACE INTO lockouts (key, strikes, until) VALUES (?, ?, ?)").run(key, strikes, now + Math.min(windowMs * 2 ** (strikes - 1), MAX_STRIKE_MS));
}
/** Gives back one hit, for an attempt that was counted before it was known to be good. */
export const refund = (key: string) => { getDb().prepare("DELETE FROM rate_events WHERE rowid = (SELECT rowid FROM rate_events WHERE key = ? ORDER BY at DESC LIMIT 1)").run(key); };
export const clearRate = (key: string) => { getDb().prepare("DELETE FROM rate_events WHERE key = ?").run(key); getDb().prepare("DELETE FROM lockouts WHERE key = ?").run(key); };
/** How many failures are on the books for this key. */
export const failures = (key: string) => used(key, Date.now());
export function sweepLimits() {
  const now = Date.now();
  getDb().prepare("DELETE FROM rate_events WHERE expires_at <= ?").run(now);
  getDb().prepare("DELETE FROM lockouts WHERE until + ? <= ?").run(QUIET_MS, now);
}
