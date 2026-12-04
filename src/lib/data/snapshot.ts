/**
 * Upgrade guard. Before a newer version of the app first rewrites saved data, or whenever loading had to skip a record,
 * the untouched saved text is kept so it can be put back. Never taken while the lock is on (data is only stored sealed).
 */
export const SCHEMA_VERSION = 2;
const SNAP_KEY = "overbill:snapshot";
const SCHEMA_KEY = "overbill:schema";
const DB = "overbill-snapshot";

export interface Snapshot { at: string; fromSchema: number; dropped: number; raw: string }

/** Ordered upgrades: entry N turns schema N into N+1. Schema 2 only added optional fields, so nothing is rewritten. */
export const MIGRATIONS: Record<number, (data: Record<string, unknown>) => Record<string, unknown>> = { 1: (d) => d };

export function migrate(raw: string, from: number): string {
  if (from >= SCHEMA_VERSION) return raw;
  try {
    let data = JSON.parse(raw) as Record<string, unknown>;
    for (let v = Math.max(1, from); v < SCHEMA_VERSION; v++) data = MIGRATIONS[v]?.(data) ?? data;
    return JSON.stringify(data);
  } catch { return raw; } // unreadable data is left for the validator to reject; the snapshot still holds it
}

export function storedSchema(): number {
  try { const n = Number(window.localStorage.getItem(SCHEMA_KEY)); return Number.isInteger(n) && n > 0 ? n : 1; } catch { return 1; }
}

const idb = <T,>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  const req = indexedDB.open(DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore("s");
  req.onerror = () => reject(req.error);
  req.onsuccess = () => {
    const tx = req.result.transaction("s", mode), r = run(tx.objectStore("s"));
    tx.oncomplete = () => { resolve(r.result); req.result.close(); };
    tx.onerror = () => { reject(tx.error); req.result.close(); };
  };
});

/** Call right after reading saved data and before anything writes. */
export function guardUpgrade(raw: string, dropped: number) {
  const from = storedSchema();
  if (from === SCHEMA_VERSION && dropped === 0) return;
  const snap: Snapshot = { at: new Date().toISOString(), fromSchema: from, dropped, raw };
  try { window.localStorage.setItem(SNAP_KEY, JSON.stringify(snap)); }
  catch { if (typeof indexedDB !== "undefined") void idb("readwrite", (s) => s.put(snap, SNAP_KEY)).catch(() => {}); }
  try { window.localStorage.setItem(SCHEMA_KEY, String(SCHEMA_VERSION)); } catch { /* asked again next load, which only repeats the snapshot */ }
}

export async function readSnapshot(): Promise<Snapshot | null> {
  try { const v = window.localStorage.getItem(SNAP_KEY); if (v) return JSON.parse(v) as Snapshot; } catch { /* fall through */ }
  if (typeof indexedDB === "undefined") return null;
  try { return (await idb<Snapshot | undefined>("readonly", (s) => s.get(SNAP_KEY))) ?? null; } catch { return null; }
}

export function clearSnapshot() {
  try { window.localStorage.removeItem(SNAP_KEY); } catch { /* ignore */ }
  if (typeof indexedDB !== "undefined") void idb("readwrite", (s) => s.delete(SNAP_KEY)).catch(() => {});
}
