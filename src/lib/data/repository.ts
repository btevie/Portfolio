import { todayISO } from "../calendar-date";
import type { AppState } from "../types";
import { createSeedState } from "./seed";
import { mirrorClear, mirrorSave, mirrorSnapshot } from "./idb-mirror";
import { isLocked, sealSoon, vaultEnabled } from "./vault-session";
import { noteWriteFailure } from "./storage-health";
import { parseStoredState } from "./validate-state";
import { backupGate, CORRUPT_KEY, clearSnapshot, guardUpgrade, migrate, storedSchema } from "./snapshot";
import { reportSave } from "./save-status";
import { entityClear, entityKnows, entityLoad, entitySave, isLoaded, markLoaded } from "./entity-store";

/**
 * Persistence boundary. The UI only talks to the store, and the store only talks to a Repository.
 * Swap `localRepository` for an API/DB-backed implementation without touching any component.
 */
export interface Repository {
  /** Returns validated state plus how many invalid stored records were skipped, or null if nothing usable is stored. */
  load(): { state: AppState; dropped: number } | null;
  /** Returns false when the state could not be persisted (storage full or blocked). */
  save(state: AppState): boolean;
  clear(): void;
  /** True when another tab has written newer data than this tab last read or wrote, so saving now would silently replace it. */
  changedElsewhere?(): boolean;
}

const KEY = "overbill:v1";
/** Set when the data has outgrown localStorage and lives in IndexedDB (one record per invoice, vendor, case...). */
const BIG_KEY = "overbill:big";
const limit = (): number => { try { const n = Number(window.localStorage.getItem("overbill:big-limit")); return n > 0 ? n : 1_500_000; } catch { return 1_500_000; } };
const isBig = () => { try { return window.localStorage.getItem(BIG_KEY) === "1"; } catch { return false; } };
const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("overbill-big") : null;
let backupTimer: ReturnType<typeof setTimeout> | null = null;

/** The newest state waiting for the upgrade backup to finish. */
let held: AppState | null = null;

/** The day the last snapshot of big data was taken: one a day, since each is a full copy. */
let snapshotDay = "";

/** After a big save: tell other tabs to reload from IndexedDB, and refresh the backup file if the person chose one. */
function afterBigSave(state: AppState) {
  channel?.postMessage("saved");
  const day = todayISO();
  if (snapshotDay !== day) { snapshotDay = day; void mirrorSnapshot(JSON.stringify(state), day); }
  if (backupTimer) clearTimeout(backupTimer);
  backupTimer = setTimeout(() => { backupTimer = null; void import("../file-backup").then((m) => m.writeBackupFile(() => JSON.stringify(state))).catch(() => {}); }, 2000);
}
/** Another tab saved big data: run `fn` so this tab adopts it instead of overwriting it later. */
export function onBigDataChanged(fn: () => void) { channel?.addEventListener("message", fn); return () => channel?.removeEventListener("message", fn); }

/** True while big data is still in IndexedDB and not yet loaded: the app must wait, and nothing may be saved. */
export const needsHydration = () => typeof window !== "undefined" && isBig() && !isLoaded() && !vaultEnabled(); // with the lock on, only the sealed copy counts

/** Loads big data from IndexedDB, validates it like any stored state, and returns it. Null if there is none. */
export async function hydrateBig(): Promise<{ state: AppState; dropped: number } | null> {
  const raw = await entityLoad();
  if (!raw) { markLoaded(); return null; }
  const json = JSON.stringify(raw);
  const parsed = parseStoredState(migrate(json, storedSchema()));
  if (!parsed) { corrupt = json; throw new Error("Saved data is damaged"); } // not marked as loaded, so nothing is written over it
  markLoaded();
  if (!vaultEnabled()) guardUpgrade(json, parsed?.dropped ?? 1);
  if (parsed) entityKnows(parsed.state);
  return parsed;
}

/** The last localStorage payload this tab read or wrote, so a storage event carrying the same bytes (another tab re-saving unchanged data) needs no reparse. */
let lastRaw: string | null = null;
/** Marks a payload this tab itself just wrote outside the repository (e.g. when the lock is turned off), so the next save is not mistaken for a conflict. */
export const setKnownRaw = (v: string) => { lastRaw = v; };
export const isKnownRaw = (v: string | null): boolean => v !== null && v === lastRaw;

/** The unreadable save found by this page load, if any. */
let corrupt: string | null = null;
function quarantine(raw: string) {
  corrupt = raw;
  try { window.localStorage.setItem(CORRUPT_KEY, raw); unrescued = null; } catch { unrescued = raw; /* still held in memory for download */ }
}
/** Unreadable saved data that could not be copied aside yet: nothing may be written over it until it has been. */
let unrescued: string | null = null;
/** True when what is stored right now was written by a newer Overbill, perhaps by another tab since this one loaded. */
function newerOnDisk(): boolean {
  try { const raw = window.localStorage.getItem(KEY); return raw !== null && raw !== lastRaw && Number((JSON.parse(raw) as { version?: unknown } | null)?.version) > 1; } catch { return false; }
}
/** Checked before the app is shown. Returns the damaged text, or null when the saved data is readable (or there is none). */
export function corruptStored(): string | null {
  if (typeof window === "undefined" || corrupt !== null) return corrupt;
  try {
    if (vaultEnabled() || isBig()) return null;
    const raw = window.localStorage.getItem(KEY);
    if (raw && !parseStoredState(migrate(raw, storedSchema()))) quarantine(raw);
  } catch { /* storage blocked: nothing to recover */ }
  return corrupt;
}
export const damagedData = () => corrupt;
/** Starts fresh but leaves snapshots, the second copy and the quarantined text alone. */
export function safeReset() { try { window.localStorage.removeItem(KEY); window.localStorage.removeItem(BIG_KEY); } catch { /* ignore */ } corrupt = null; }

/** Plain (unlocked, small-data) mode only: the stored text is not what this tab last saw. Big data and the lock have their own change signals. */
function storedChangedSinceSeen(): boolean {
  if (typeof window === "undefined" || vaultEnabled() || isBig()) return false;
  try { const raw = window.localStorage.getItem(KEY); return raw !== null && raw !== lastRaw; } catch { return false; }
}

export const localRepository: Repository = {
  changedElsewhere: storedChangedSinceSeen,
  load() {
    if (isBig()) return null; // the store waits for hydrateBig()
    try {
      const raw = window.localStorage.getItem(KEY);
      if (!raw) return null;
      lastRaw = raw;
      const parsed = parseStoredState(migrate(raw, storedSchema()));
      if (!vaultEnabled()) { guardUpgrade(raw, parsed?.dropped ?? 1); if (!parsed) quarantine(raw); }
      return parsed;
    } catch {
      return null;
    }
  },
  save(state) {
    // With the lock on, data is only ever written sealed, and never while locked (a locked app must not overwrite what it cannot read).
    if (vaultEnabled()) { if (!isLocked()) sealSoon(JSON.stringify(state)); return true; }
    if (needsHydration()) return true; // never overwrite big data that has not been read yet
    if (newerOnDisk()) return false; // a newer version owns this data; the person is told the save failed
    if (unrescued !== null) { quarantine(unrescued); if (unrescued !== null) return false; }
    // The copy of the older data must be safe before anything writes over it.
    const gate = backupGate();
    if (gate) {
      held = state;
      void gate.then((ok) => { if (held !== state) return; held = null; if (!ok || !this.save(state)) reportSave(false); });
      return true;
    }
    if (isBig()) { void entitySave(state).then(() => { reportSave(true); afterBigSave(state); }, (e) => { noteWriteFailure(e); reportSave(false); }); return true; }
    const json = JSON.stringify(state);
    if (json.length > limit() && typeof indexedDB !== "undefined") {
      // Outgrew localStorage: move to IndexedDB. The marker is set only after everything has been written there.
      void entitySave(state).then(() => { try { window.localStorage.setItem(BIG_KEY, "1"); window.localStorage.removeItem(KEY); } catch { /* keep the old copy */ } reportSave(true); void mirrorClear(true); afterBigSave(state); }, (e) => { noteWriteFailure(e); reportSave(false); }); // on failure the localStorage copy stays
      return true;
    }
    mirrorSave(json); // second copy in IndexedDB, written even when localStorage is full
    try {
      window.localStorage.setItem(KEY, json);
      lastRaw = json;
      reportSave(true);
      return true;
    } catch (e) {
      noteWriteFailure(e); // a full localStorage is remembered and shown, even though IndexedDB may take the save
      // localStorage is full: IndexedDB has far more room, so move there instead of losing the save.
      if (typeof indexedDB === "undefined") return false; // the store surfaces this to the user
      void entitySave(state).then(() => { try { window.localStorage.setItem(BIG_KEY, "1"); window.localStorage.removeItem(KEY); } catch { /* keep going */ } reportSave(true); void mirrorClear(true); afterBigSave(state); }, (e) => { noteWriteFailure(e); reportSave(false); }); // on failure the older localStorage copy stays
      return true;
    }
  },
  clear() {
    held = null;
    unrescued = null;
    reportSave(true);
    try { window.localStorage.removeItem(KEY); window.localStorage.removeItem(BIG_KEY); } catch { /* ignore */ }
    void mirrorClear();
    void entityClear().catch(() => {});
    void clearSnapshot();
  },
};

export const getInitialState = (): AppState => createSeedState();
