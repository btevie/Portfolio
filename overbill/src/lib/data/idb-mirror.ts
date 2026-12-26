/**
 * A second copy of the app's data in IndexedDB. localStorage holds about 5 MB and some browsers clear it when space is
 * tight; IndexedDB holds far more and is asked to be persistent. The mirror is only read to offer a restore when
 * localStorage has lost the data, so it can never overwrite newer data by itself.
 */
import { todayISO } from "../calendar-date";
import { reportMirror } from "./save-status";
import { ensurePersistence, noteWriteFailure, refreshSoon } from "./storage-health";

const DB = "overbill";
const STORE = "mirror";
const KEY = "state";
const REV_KEY = "state-revision";
// Kept in localStorage because it can be read and written with nothing awaited, and every tab sees it at once.
const WIPED_KEY = "overbill:wiped-at";
const wipedAt = (): string | null => { try { return localStorage.getItem(WIPED_KEY); } catch { return null; } };

/**
 * Opened without a fixed version: a database that exists but lacks our store (made empty by something else on this address)
 * would never get an upgrade at a fixed one, and every read and write would fail from then on. It is raised one version to add it.
 */
const open = (version?: number) => new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open(DB, version);
  req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
  req.onsuccess = () => {
    const db = req.result;
    db.onversionchange = () => db.close(); // never hold up a repair in another tab
    if (db.objectStoreNames.contains(STORE)) return resolve(db);
    const next = db.version + 1;
    db.close();
    // Another caller may have repaired it first, which makes `next` already current: that opens without an upgrade and passes.
    open(next).then(resolve, reject);
  };
  req.onerror = () => reject(req.error);
});

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const r = run(t.objectStore(STORE));
      let result: T;
      r.onsuccess = () => { result = r.result; };
      r.onerror = () => reject(r.error);
      // Only report success once the transaction has committed: a request can succeed and the transaction still abort.
      t.oncomplete = () => resolve(result);
      t.onabort = () => reject(t.error ?? new Error("IndexedDB transaction aborted"));
    });
  } finally { db.close(); }
}

/** Small side values kept beside the mirror (such as the chosen backup file). Never used for invoice data. */
export const kvGet = async <T,>(key: string): Promise<T | undefined> => { try { return (await tx("readonly", (s) => s.get(key))) as T | undefined; } catch { return undefined; } };
export const kvSet = (key: string, value: unknown) => tx("readwrite", (s) => s.put(value, key));
export const kvKeys = async (): Promise<string[]> => (await tx("readonly", (s) => s.getAllKeys())).map(String);
export const kvDelete = (key: string) => tx("readwrite", (s) => s.delete(key));

export const mirrorSupported = () => typeof indexedDB !== "undefined";

/** The primary copy and the daily copies fail and recover on their own; the warning clears only when both are fine. */
let primaryOk = true, dailyOk = true;
const report = () => reportMirror(primaryOk && dailyOk);
let timer: ReturnType<typeof setTimeout> | null = null;
let askedPersist = false;

/** Debounced so a burst of edits writes once. Failures are ignored: the mirror is a safety net, not the source of truth. */
let revision = 0;
const stamp = () => `${Date.now().toString(36).padStart(10, "0")}-${(revision++).toString(36).padStart(6, "0")}`;

export function mirrorSave(json: string): void {
  if (!mirrorSupported()) return;
  if (timer) clearTimeout(timer);
  const mine = stamp(); // taken now, when the snapshot was made, so a tab that wakes late cannot give an older snapshot a newer stamp
  timer = setTimeout(() => {
    timer = null;
    writeNewest(json, mine).then(() => { primaryOk = true; report(); }, (e) => { noteWriteFailure(e); primaryOk = false; report(); }); // the mirror is a safety net, but a failed copy is shown, not hidden
    void mirrorSnapshot(json, todayISO());
    void import("../file-backup").then((m) => m.writeBackupFile(json)).catch(() => { /* best effort */ });
    if (!askedPersist) { askedPersist = true; void ensurePersistence().finally(() => refreshSoon()); } else refreshSoon();
  }, 600);
}

export async function mirrorLoad(): Promise<string | null> {
  if (!mirrorSupported()) return null;
  try { return ((await tx("readonly", (s) => s.get(KEY))) as string | undefined) ?? null; } catch { return null; }
}

/** Resolves false if the copy may still be there. `keepDays` retires only the mirror (the data moved), not the daily history. */
export async function mirrorClear(keepDays = false): Promise<boolean> {
  if (timer) { clearTimeout(timer); timer = null; } // a pending write must not bring back what was just deleted
  if (!mirrorSupported()) return true;
  // Delete the snapshot and advance the revision in one transaction. A save that another tab queued before this moment carries an
  // older stamp, so writeNewest rejects it; a genuinely newer save still wins.
  const deletedAt = stamp();
  if (!keepDays) { try { localStorage.setItem(WIPED_KEY, deletedAt); } catch { /* storage blocked */ } } // before anything is deleted, so a pending daily copy sees it
  try {
    const db = await open();
    try {
      await new Promise<void>((resolve, reject) => {
        const t = db.transaction(STORE, "readwrite");
        const store = t.objectStore(STORE);
        const get = store.get(REV_KEY);
        get.onsuccess = () => {
          const current = get.result as string | undefined;
          if (current && current > deletedAt) return; // a newer snapshot was saved after this clear was requested: keep it
          store.delete(KEY); if (!keepDays) store.delete(DAY_KEY); store.put(deletedAt, REV_KEY);
        };
        t.oncomplete = () => resolve();
        t.onabort = () => reject(t.error ?? new Error("IndexedDB transaction aborted"));
      });
    } finally { db.close(); }
    return true;
  } catch { return false; }
}

/** Writes only if this snapshot is newer than the stored one, decided inside the write transaction. An older tab waking late cannot replace newer data. */
async function writeNewest(json: string, mine: string): Promise<void> {
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(STORE, "readwrite");
      const store = t.objectStore(STORE);
      const get = store.get(REV_KEY);
      get.onsuccess = () => {
        const current = get.result as string | undefined;
        if (current && current > mine) return; // a newer snapshot is already stored
        store.put(json, KEY); store.put(mine, REV_KEY);
      };
      t.oncomplete = () => resolve();
      t.onabort = () => reject(t.error ?? new Error("IndexedDB transaction aborted"));
    });
  } finally { db.close(); }
}

const KEEP_DAYS = 7;
const DAY_KEY = "days";

/** One rolling copy per day (the last 7), so a bad edit or restore can be undone. Held as one record, so it is cleared in one write. */
/** False when the copy could not be written. A copy asked for before the data was wiped (lock turned on, erase) is dropped, not written back. */
export async function mirrorSnapshot(json: string, day: string): Promise<boolean> {
  if (!mirrorSupported()) return false;
  const before = wipedAt(); // read at the moment of the call: a wipe from here on, in any tab, drops this copy
  try {
    const db = await open();
    try {
      await new Promise<void>((resolve, reject) => {
        const t = db.transaction(STORE, "readwrite");
        const store = t.objectStore(STORE);
        const days = store.get(DAY_KEY);
        days.onsuccess = () => {
          if (wipedAt() !== before) return;
          store.put([{ day, json }, ...((days.result as { day: string; json: string }[] | undefined) ?? []).filter((d) => d.day !== day)].slice(0, KEEP_DAYS), DAY_KEY);
        };
        t.oncomplete = () => resolve();
        t.onabort = () => reject(t.error ?? new Error("IndexedDB transaction aborted"));
      });
    } finally { db.close(); }
    dailyOk = true; report();
    return true;
  } catch (e) { noteWriteFailure(e); dailyOk = false; report(); return false; }
}
export const mirrorSnapshots = async (): Promise<{ day: string; json: string }[]> => (mirrorSupported() ? (await kvGet<{ day: string; json: string }[]>(DAY_KEY)) ?? [] : []);
