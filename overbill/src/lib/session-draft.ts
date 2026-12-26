/**
 * Reload-safe drafts. Kept in sessionStorage only: it survives a reload or crash of this tab, is gone when the tab closes, and never
 * leaves the browser. No network, no files or file bytes, and a stale or oversized draft is dropped rather than restored.
 */
import { safeJsonParse } from "./safe-json";

export const DRAFT_PREFIX = "overbill:draft:";
export const DRAFT_VERSION = 1;
export const DRAFT_MAX_AGE_MS = 6 * 3_600_000;
export const DRAFT_MAX_BYTES = 200_000;
/**
 * Where the lock is off, a draft is kept in localStorage instead, so it also survives the system closing the app while it sat in the
 * background (an iPhone does that after a while, and a home-screen app starts with empty sessionStorage). It is kept for four days,
 * which covers a long weekend. With the lock on, drafts stay in sessionStorage as before: nothing readable is left on disk.
 */
export const DRAFT_KEEP_MS = 4 * 24 * 3_600_000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
interface Envelope<T> { v: number; at: number; data: T }
const keyOf = (scope: string) => `${DRAFT_PREFIX}${scope}`;

/** Returns false when the draft is too big or storage refused it. An empty value clears the draft instead. */
export function saveDraft<T>(store: Store, scope: string, data: T, now = Date.now(), isEmpty: (d: T) => boolean = () => false): boolean {
  try {
    if (isEmpty(data)) { store.removeItem(keyOf(scope)); return true; }
    const raw = JSON.stringify({ v: DRAFT_VERSION, at: now, data } satisfies Envelope<T>);
    if (raw.length > DRAFT_MAX_BYTES) return false;
    store.setItem(keyOf(scope), raw);
    return true;
  } catch { return false; }
}

/** The saved draft if it is recent, current and passes `valid`; otherwise null (and a bad one is removed). */
export function loadDraft<T>(store: Store, scope: string, valid: (x: unknown) => x is T, now = Date.now(), maxAgeMs = DRAFT_MAX_AGE_MS): T | null {
  try {
    const raw = store.getItem(keyOf(scope));
    if (!raw) return null;
    const env = safeJsonParse(raw) as Partial<Envelope<unknown>> | null;
    if (!env || env.v !== DRAFT_VERSION || typeof env.at !== "number" || now - env.at > maxAgeMs || env.at > now + 60_000 || !valid(env.data)) { store.removeItem(keyOf(scope)); return null; }
    return env.data;
  } catch { try { store.removeItem(keyOf(scope)); } catch { /* storage unavailable */ } return null; }
}

export function clearDraft(store: Store, scope: string): void { try { store.removeItem(keyOf(scope)); } catch { /* storage unavailable */ } }

/** Removes every draft (sign-out, erase, lock). */
export function clearAllDrafts(store: Store): number {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k?.startsWith(DRAFT_PREFIX)) keys.push(k); }
  keys.forEach((k) => store.removeItem(k));
  return keys.length;
}

export const isStringMap = (x: unknown): x is Record<string, string> => !!x && typeof x === "object" && !Array.isArray(x) && Object.values(x).every((v) => typeof v === "string" && v.length <= 20_000);
