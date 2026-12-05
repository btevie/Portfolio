/**
 * The last few copies of the data, taken just before a bulk or destructive change. Kept in localStorage, within a size budget so
 * they never crowd out the live data. Never taken while the lock is on, and removed with every other unsealed copy.
 */
import { newId } from "../ids";

export const ROLLING_KEY = "overbill:rolling";
export const ROLLING_MAX = 5;
export const ROLLING_BUDGET = 2_000_000;
export interface RollingSnapshot { id: string; at: string; label: string; raw: string }

const listeners = new Set<() => void>();
export const subscribeRolling = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };

export function rollingRaw(): string {
  try { return window.localStorage.getItem(ROLLING_KEY) ?? "[]"; } catch { return "[]"; }
}

export function parseRolling(raw: string): RollingSnapshot[] {
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((x): x is RollingSnapshot => !!x && typeof x.id === "string" && typeof x.at === "string" && typeof x.label === "string" && typeof x.raw === "string").slice(0, ROLLING_MAX) : [];
  } catch { return []; }
}

export const listRolling = () => parseRolling(rollingRaw());

/** False when no copy could be kept (storage blocked, or the data is larger than the budget). */
export function takeRolling(label: string, raw: string, now = new Date()): boolean {
  if (typeof window === "undefined" || raw.length > ROLLING_BUDGET) return false;
  const old = listRolling();
  if (old[0]?.raw === raw) return true;
  const list = [{ id: newId().slice(0, 12), at: now.toISOString(), label, raw }, ...old].slice(0, ROLLING_MAX);
  while (list.length > 1 && list.reduce((n, s) => n + s.raw.length, 0) > ROLLING_BUDGET) list.pop();
  while (list.length) {
    try { window.localStorage.setItem(ROLLING_KEY, JSON.stringify(list)); listeners.forEach((l) => l()); return true; }
    catch { list.pop(); } // storage full: keep fewer
  }
  return false;
}
