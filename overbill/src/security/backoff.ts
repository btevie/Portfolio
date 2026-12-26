/**
 * Failed-unlock backoff, shared by the profile password and the encrypted lock. Pure: the caller passes the stored record and the clock.
 * Three free tries, then 1 s, 2 s, 4 s ... up to 5 minutes; from the tenth failure in a row the wait is 15 minutes.
 * A clock set backwards cannot shorten a wait: the failure time is never later than "now".
 */
export interface FailRecord { n: number; t: number }
export const FREE_TRIES = 3;
export const MAX_BACKOFF_S = 300;
export const LOCKOUT_AT = 10;
export const LOCKOUT_S = 900;

export const delaySeconds = (n: number): number => (n < FREE_TRIES ? 0 : n >= LOCKOUT_AT ? LOCKOUT_S : Math.min(2 ** (n - FREE_TRIES), MAX_BACKOFF_S));

/** Seconds still to wait (0 = may try). */
export function waitFor(rec: FailRecord | null, now: number): number {
  if (!rec || !Number.isFinite(rec.n) || !Number.isFinite(rec.t)) return 0;
  const d = delaySeconds(rec.n);
  return d === 0 ? 0 : Math.max(0, Math.ceil((Math.min(rec.t, now) + d * 1000 - now) / 1000));
}
export const afterFailure = (rec: FailRecord | null, now: number): FailRecord => ({ n: Math.max(0, Math.floor(rec?.n ?? 0)) + 1, t: now });

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** A limiter that keeps its record under one storage key. Storage that cannot be read or written never locks anyone out by itself. */
export function limiter(key: string, store: () => Store = () => localStorage, clock: () => number = Date.now) {
  const read = (): FailRecord | null => { try { const f = JSON.parse(store().getItem(key) ?? "null") as Partial<FailRecord> | null; return f && typeof f.n === "number" && typeof f.t === "number" ? { n: f.n, t: f.t } : null; } catch { return null; } };
  return {
    wait: () => waitFor(read(), clock()),
    fail: () => { try { store().setItem(key, JSON.stringify(afterFailure(read(), clock()))); } catch { /* ignore */ } },
    reset: () => { try { store().removeItem(key); } catch { /* ignore */ } },
    count: () => read()?.n ?? 0,
  };
}
