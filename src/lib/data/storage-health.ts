/**
 * Storage persistence and pressure. Everything here is local: it asks the browser how much room is left and whether the data may be
 * evicted, and turns the answer into one plain warning. `assess` is pure, so every threshold is unit-tested without a browser.
 */
export type StorageLevel = "ok" | "tight" | "critical" | "unknown";
export type PersistResult = "granted" | "already" | "denied" | "unsupported" | "error";
export interface StorageHealth {
  level: StorageLevel;
  usage: number | null; quota: number | null;
  /** 0-100, or null when the browser gave no figures. */
  pct: number | null;
  persisted: boolean | null;
  /** A save or mirror write was refused for lack of room since the page opened. */
  writeRefused: boolean;
  /** The person should be asked to export or archive now. */
  exportAdvised: boolean;
  message: string;
}

export const TIGHT_PCT = 80, CRITICAL_PCT = 95;

/** Browsers name a full store differently (QuotaExceededError, NS_ERROR_DOM_QUOTA_REACHED, code 22 or 1014). */
export function isQuotaError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const x = e as { name?: unknown; code?: unknown; message?: unknown };
  return x.name === "QuotaExceededError" || x.name === "NS_ERROR_DOM_QUOTA_REACHED" || x.code === 22 || x.code === 1014 || (typeof x.message === "string" && /quota/i.test(x.message));
}

export function assess(input: { usage?: number | null; quota?: number | null; persisted?: boolean | null; writeRefused?: boolean }): StorageHealth {
  const usage = Number.isFinite(input.usage) && (input.usage as number) >= 0 ? (input.usage as number) : null;
  const quota = Number.isFinite(input.quota) && (input.quota as number) > 0 ? (input.quota as number) : null;
  const persisted = input.persisted ?? null, writeRefused = !!input.writeRefused;
  const pct = usage !== null && quota !== null ? Math.min(100, Math.round((usage / quota) * 1000) / 10) : null;
  const level: StorageLevel = writeRefused || (pct !== null && pct >= CRITICAL_PCT) ? "critical" : pct !== null && pct >= TIGHT_PCT ? "tight" : pct === null ? "unknown" : "ok";
  const unprotected = persisted === false; // the browser may clear this data when the device runs low
  const exportAdvised = level === "tight" || level === "critical" || (unprotected && level !== "ok" && level !== "unknown");
  const message = level === "critical"
    ? writeRefused ? "This browser refused a save because storage is full. Export a copy now, then archive or delete old bills to make room." : `Browser storage is ${pct}% full. Export a copy now and archive old bills before the next save fails.`
    : level === "tight" ? `Browser storage is ${pct}% full. Export a copy and archive old bills soon.${unprotected ? " The browser may also clear this data when the device runs low on space." : ""}`
    : "";
  return { level, usage, quota, pct, persisted, writeRefused, exportAdvised, message };
}

type Nav = { storage?: { estimate?: () => Promise<{ usage?: number; quota?: number }>; persist?: () => Promise<boolean>; persisted?: () => Promise<boolean> } };
const nav = (): Nav => (typeof navigator === "undefined" ? {} : (navigator as unknown as Nav));

/** Asks the browser not to evict this site's data. Safe to call again: a granted answer is not asked twice. */
export async function ensurePersistence(n: Nav = nav()): Promise<PersistResult> {
  const s = n.storage;
  if (!s?.persist) return "unsupported";
  try {
    if (s.persisted && (await s.persisted())) return "already";
    return (await s.persist()) ? "granted" : "denied";
  } catch { return "error"; }
}

let refused = false, refusals = 0, persistedNow: boolean | null = null, current: StorageHealth = assess({});
const listeners = new Set<() => void>();
export const storageHealth = () => current;
export const onStorageHealth = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const publish = (next: StorageHealth) => {
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  current = next; listeners.forEach((l) => l());
};

/** Called wherever a write can fail. A quota failure is remembered and shown; any other failure is left to the save banner. */
export function noteWriteFailure(e: unknown): boolean {
  if (!isQuotaError(e)) return false;
  refused = true; refusals++;
  publish(assess({ usage: current.usage, quota: current.quota, persisted: persistedNow, writeRefused: true }));
  void refreshStorageHealth(); // a full localStorage that IndexedDB absorbed clears itself; a real quota failure stays
  return true;
}
/** A later successful save does not clear the warning on its own: only a fresh estimate below the thresholds does. */
export async function refreshStorageHealth(n: Nav = nav()): Promise<StorageHealth> {
  const s = n.storage, seen = refusals; // a refusal that arrives while this waits is newer than the estimate
  let usage: number | null = null, quota: number | null = null;
  try { const e = await s?.estimate?.(); usage = e?.usage ?? null; quota = e?.quota ?? null; } catch { /* no estimate: the level stays "unknown" */ }
  try { persistedNow = (await s?.persisted?.()) ?? null; } catch { persistedNow = null; }
  const next = assess({ usage, quota, persisted: persistedNow, writeRefused: refused && !(seen === refusals && usage !== null && quota !== null && usage / quota < TIGHT_PCT / 100) });
  if (!next.writeRefused && seen === refusals) refused = false;
  publish(next);
  return next;
}
let last = 0;
/** At most one estimate every 30 s, so a burst of saves costs nothing. */
export function refreshSoon(now = Date.now()) { if (now - last < 30_000) return; last = now; void refreshStorageHealth(); }
export function resetStorageHealthForTests() { refused = false; refusals = 0; persistedNow = null; current = assess({}); last = 0; }

/**
 * Can this browser keep data at all? Private or restricted modes may refuse every write (or throw on first touch of localStorage).
 * Writes and removes one tiny test key. "blocked" means data will vanish when the tab closes; "full" means room ran out.
 */
export type StorageProbe = "ok" | "blocked" | "full";
export function probeStorage(store?: Pick<Storage, "setItem" | "removeItem">): StorageProbe {
  try {
    const s = store ?? (typeof window === "undefined" ? undefined : window.localStorage);
    if (!s) return "blocked";
    s.setItem("overbill:probe", "1"); s.removeItem("overbill:probe");
    return "ok";
  } catch (e) { return isQuotaError(e) ? "full" : "blocked"; }
}
export const BLOCKED_MESSAGE = "This browser is not letting Overbill keep anything (private or restricted mode). You can still check bills, but nothing will be here after you close this tab. Download a backup before you leave, or open Overbill in a normal window.";
