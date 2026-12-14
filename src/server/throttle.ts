import { getDb } from "./db";

/**
 * Progressive delay for one account. After a few free tries each further wrong one has to wait twice as long as the last, up to
 * a short ceiling. Unlike a fixed "25 an hour" lock, someone guessing at another person's account can never shut it for long.
 */
const FREE = 5, BASE_MS = 30_000, MAX_MS = 5 * 60_000, FORGET_MS = 3_600_000;

export type Attempt = { kind: "ALLOWED" } | { kind: "WAIT"; retryAt: number };

/**
 * Counts the try before the password is checked, in one synchronous step, so a burst of parallel guesses cannot all get in.
 * A correct password clears the count with `clearAttempts`.
 */
export function reserveAttempt(key: string, now = Date.now()): Attempt {
  const db = getDb();
  const row = db.prepare("SELECT n, next_at, seen_at FROM throttle WHERE key = ?").get(key) as { n: number; next_at: number; seen_at: number } | undefined;
  if (row && row.next_at > now) return { kind: "WAIT", retryAt: row.next_at };
  const n = row && row.seen_at + FORGET_MS > now ? row.n + 1 : 1;
  const delay = n < FREE ? 0 : Math.min(MAX_MS, BASE_MS * 2 ** Math.min(n - FREE, 10));
  db.prepare("INSERT OR REPLACE INTO throttle (key, n, next_at, seen_at) VALUES (?, ?, ?, ?)").run(key, n, now + delay, now);
  return { kind: "ALLOWED" };
}
export const clearAttempts = (key: string) => { getDb().prepare("DELETE FROM throttle WHERE key = ?").run(key); };
