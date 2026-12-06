/**
 * Upgrade guard. Before a newer version of the app first rewrites saved data, or whenever loading had to skip a record,
 * the untouched saved text is kept so it can be put back. Never taken while the lock is on (data is only stored sealed).
 */
import { ROLLING_KEY } from "./rolling-snapshots";

export const SCHEMA_VERSION = 2;
/** An unreadable save is copied here before anything can write over it. */
export const CORRUPT_KEY = "overbill:corrupt";
const SNAP_KEY = "overbill:snapshot";
const SCHEMA_KEY = "overbill:schema";
/** A larger copy goes straight to IndexedDB, so it never takes up the room localStorage needs for the live data. */
export const LOCAL_SNAPSHOT_MAX = 500_000;
const DB = "overbill-snapshot";

export interface Snapshot { at: string; fromSchema: number; dropped: number; raw: string }

/** Ordered upgrades: entry N turns schema N into N+1. Schema 2 only added optional fields, so nothing is rewritten. */
export const MIGRATIONS: Record<number, (data: Record<string, unknown>) => Record<string, unknown>> = {
  // Early saves could lack whole lists. Only absent ones are filled; a present but malformed list is left for the validator to reject.
  1: (d) => (d && d.version === 1 && Array.isArray(d.invoices) && Array.isArray(d.vendors)
    ? { contractRates: [], recovery: [], credits: [], decisions: {}, ...d } : d),
};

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

let pending: Promise<void> = Promise.resolve();
/** Set while the copy of the older data is not yet safe. Resolves true once it is. */
let gate: Promise<boolean> | null = null;
export const backupGate = (): Promise<boolean> | null => gate;

/** Call right after reading saved data and before anything writes. The schema marker only advances once a copy is really saved. */
export function guardUpgrade(raw: string, dropped: number): Promise<void> {
  const from = storedSchema();
  if (from === SCHEMA_VERSION && dropped === 0) return pending;
  const snap: Snapshot = { at: new Date().toISOString(), fromSchema: from, dropped, raw };
  const advance = () => { try { window.localStorage.setItem(SCHEMA_KEY, String(SCHEMA_VERSION)); } catch { /* asked again next load, which only repeats the snapshot */ } };
  try {
    if (raw.length > LOCAL_SNAPSHOT_MAX && typeof indexedDB !== "undefined") throw new Error("large copy");
    window.localStorage.setItem(SNAP_KEY, JSON.stringify(snap)); advance(); gate = null;
  } catch {
    if (typeof indexedDB === "undefined") gate = Promise.resolve(false);
    else {
      const mine: Promise<boolean> = idb("readwrite", (s) => s.put(snap, SNAP_KEY)).then(
        () => { try { const l = window.localStorage.getItem(SNAP_KEY); const at = l ? (JSON.parse(l) as Snapshot).at : ""; if (!l || at <= snap.at) window.localStorage.removeItem(SNAP_KEY); /* a newer local copy from an overlapping call is not ours to delete */ } catch { /* the newer copy still wins on read */ } advance(); if (gate === mine) gate = null; return true; },
        () => false, // not saved: nothing is written over the older data, and the next load tries again
      );
      gate = mine;
      pending = Promise.all([pending, mine]).then(() => {});
    }
  }
  return pending;
}

/** The newest copy wins: when localStorage was too full for a new one, it went to IndexedDB and the older one is still here. */
export async function readSnapshot(): Promise<Snapshot | null> {
  let local: Snapshot | null = null, big: Snapshot | null = null;
  try { const v = window.localStorage.getItem(SNAP_KEY); if (v) local = JSON.parse(v) as Snapshot; } catch { /* fall through */ }
  if (typeof indexedDB !== "undefined") try { big = (await idb<Snapshot | undefined>("readonly", (s) => s.get(SNAP_KEY))) ?? null; } catch { /* only the local copy */ }
  return local && big ? (big.at > local.at ? big : local) : local ?? big;
}

/** Resolves true only once both copies are gone. */
export async function clearSnapshot(): Promise<boolean> {
  gate = null; // the person is erasing, so there is nothing left to protect
  let ok = true;
  try { window.localStorage.removeItem(ROLLING_KEY); window.localStorage.removeItem(CORRUPT_KEY); } catch { ok = false; }
  try { window.localStorage.removeItem(SNAP_KEY); } catch { ok = false; }
  if (typeof indexedDB !== "undefined") try { await idb("readwrite", (s) => s.delete(SNAP_KEY)); } catch { ok = false; }
  return ok;
}
