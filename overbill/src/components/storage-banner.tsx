"use client";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Slot } from "@/components/ui/slot";
import { mirrorFailed, onSaveStatus } from "@/lib/data/save-status";
import { hasSensitiveData } from "@/lib/data/sensitive";
import { lockTurnedOff, subscribeLock, vaultEnabled } from "@/lib/data/vault-session";
import { useAppState } from "@/lib/data/store";
import { BLOCKED_MESSAGE, ensurePersistence, onStorageHealth, probeStorage, refreshStorageHealth, storageHealth } from "@/lib/data/storage-health";

/** Storage pressure and a failed second copy. The "could not save" banner stays separate: this one warns before that point. */
export function StorageBanner() {
  const h = useSyncExternalStore(onStorageHealth, storageHealth, storageHealth);
  const mirror = useSyncExternalStore(onSaveStatus, mirrorFailed, () => false);
  const [blocked, setBlocked] = useState(false);
  const sensitive = hasSensitiveData(useAppState());
  const unlocked = useSyncExternalStore(subscribeLock, () => !vaultEnabled() && !lockTurnedOff(), () => false);
  const sensitiveOpen = sensitive && unlocked;
  useEffect(() => { void Promise.resolve().then(() => setBlocked(probeStorage() === "blocked")); void ensurePersistence().finally(() => void refreshStorageHealth()); }, []); // also covers the lock and large-data modes, which never use the mirror
  if (blocked) return <Slot><div role="alert" className="border-b border-warn-line bg-warn-bg px-4 py-2 text-center text-xs text-warn"><strong>Nothing will be kept.</strong> {BLOCKED_MESSAGE}{" "}<Link href="/settings" className="ml-1 inline-flex min-h-8 items-center font-semibold underline underline-offset-2">Back up now</Link></div></Slot>;
  if (!h.exportAdvised && !mirror) return <Slot>{sensitiveOpen ? <div role="status" className="border-b border-warn-line bg-warn-bg px-4 py-2 text-center text-xs text-warn" data-testid="sensitive-unlocked"><strong>A medical bill is saved without a lock.</strong>{" "}<Link href="/settings?tab=privacy" className="ml-1 inline-flex min-h-8 items-center font-semibold underline underline-offset-2">Turn on the lock</Link></div> : null}</Slot>;
  return (
    <Slot><div role="status" className="border-b border-warn-line bg-warn-bg px-4 py-2 text-center text-xs text-warn">
      <strong>{h.exportAdvised ? "Storage is getting full." : "The second copy could not be saved."}</strong>{" "}
      {h.exportAdvised ? h.message : "Your main data is saved, but the backup copy in this browser is not up to date. Export a copy to be safe."}{" "}
      <Link href="/settings" className="ml-1 inline-flex min-h-8 items-center font-semibold underline underline-offset-2">Export or archive</Link>
    </div></Slot>
  );
}
