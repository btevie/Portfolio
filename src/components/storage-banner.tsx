"use client";
import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";
import { mirrorFailed, onSaveStatus } from "@/lib/data/save-status";
import { ensurePersistence, onStorageHealth, refreshStorageHealth, storageHealth } from "@/lib/data/storage-health";

/** Storage pressure and a failed second copy. The "could not save" banner stays separate: this one warns before that point. */
export function StorageBanner() {
  const h = useSyncExternalStore(onStorageHealth, storageHealth, storageHealth);
  const mirror = useSyncExternalStore(onSaveStatus, mirrorFailed, () => false);
  useEffect(() => { void ensurePersistence().finally(() => void refreshStorageHealth()); }, []); // also covers the lock and large-data modes, which never use the mirror
  if (!h.exportAdvised && !mirror) return null;
  return (
    <div role="status" className="border-b border-warn-line bg-warn-bg px-4 py-2 text-center text-xs text-warn">
      <strong>{h.exportAdvised ? "Storage is getting full." : "The second copy could not be saved."}</strong>{" "}
      {h.exportAdvised ? h.message : "Your main data is saved, but the backup copy in this browser is not up to date. Export a copy to be safe."}{" "}
      <Link href="/settings" className="ml-1 inline-flex min-h-8 items-center font-semibold underline underline-offset-2">Export or archive</Link>
    </div>
  );
}
