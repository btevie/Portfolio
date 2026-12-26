"use client";
import { reportSave } from "./save-status";
import { isUnlocked, openSide, sealSide, SIDE_PREFIX, subscribeLock, vaultEnabled } from "./vault-session";

/**
 * Where a small store (balances, goals, hand-added subscriptions) keeps its JSON. With the lock off it is plain localStorage. With the lock on
 * it is sealed with the vault key and never written readable; while locked nothing is read or written. Other tabs' changes are adopted, so
 * a stale tab cannot overwrite them. `apply` receives the stored JSON (or null for "nothing / locked") whenever it changes from outside.
 */
export function sideStore(key: string, apply: (json: string | null) => void) {
  const refreshFileBackup = () => {
    if (vaultEnabled()) return;
    void Promise.all([import("../file-backup"), import("./store")]).then(([backup, store]) => backup.writeBackupFile(JSON.stringify(store.getSnapshotState()))).catch(() => { /* file backups are optional */ });
  };
  const plain = (): string | null => { try { return window.localStorage.getItem(key); } catch { return null; } };
  const unseal = () => { void openSide(key).then((j) => { if (j !== null && isUnlocked()) apply(j); }, () => { /* damaged entry: the store stays empty rather than guessing */ }); };
  const sync = () => {
    if (!vaultEnabled()) { apply(plain()); return; }
    if (!isUnlocked()) { apply(null); return; }
    const old = plain(); // data kept before the lock was turned on: seal it, then remove the readable copy
    if (old !== null) { apply(old); void sealSide(key, old).then(() => { try { window.localStorage.removeItem(key); } catch { /* ignore */ } }, () => reportSave(false)); }
    else unseal();
  };
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    subscribeLock(sync);
    if (vaultEnabled() && isUnlocked()) sync(); // a store created after the lock opened has no lock transition to wait for
    window.addEventListener("storage", (e) => {
      if (e.key === key && !vaultEnabled()) apply(e.newValue);
      else if (e.key === SIDE_PREFIX + key && vaultEnabled() && isUnlocked()) unseal();
    });
  }
  return {
    /** Synchronous read: null while the lock is on (the sealed copy arrives through `apply`). */
    read: (): string | null => (vaultEnabled() ? null : plain()),
    /** False when nothing could be kept; the save-status banner is told. */
    write(json: string): boolean {
      if (vaultEnabled()) {
        if (!isUnlocked()) return false;
        void sealSide(key, json).then(() => { try { window.localStorage.removeItem(key); } catch { /* ignore */ } }, () => reportSave(false));
        return true;
      }
      try { window.localStorage.setItem(key, json); refreshFileBackup(); return true; } catch { reportSave(false); return false; }
    },
  };
}
