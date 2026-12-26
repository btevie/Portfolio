import { mirrorSnapshot } from "./data/idb-mirror";
import { getSnapshotState } from "./data/store";
import { vaultEnabled } from "./data/vault-session";
import { workspaceFile } from "./guard/sovereignty";
import { leverageSnapshot } from "./leverage-store";
import { getMoneyState } from "./money/store";
import { EMPTY_RECON, reconSnapshot } from "./recon/store";
import { subActions } from "./subs/store";
import { notify } from "./toast";

/**
 * Before any restore replaces things: one copy of everything it may overwrite, listed under the daily snapshots. Undo covers only the bills.
 * Nothing is written with the lock on, because the copy would be readable. Returns false once, with a message, when the copy could not be saved, so nothing is replaced without the person knowing.
 */
let warned = false;
export async function keepPreRestoreCopy(): Promise<boolean> {
  if (vaultEnabled()) return true;
  // An empty statement store is written out as empty, so restoring this copy also removes statements that arrived with the backup.
  const saved = await mirrorSnapshot(workspaceFile(getSnapshotState(), subActions.read(), getMoneyState(), leverageSnapshot(), new Date(), reconSnapshot() ?? EMPTY_RECON), "before-restore");
  if (saved) warned = false; // a later failure is said again
  if (saved || warned) return true;
  warned = true;
  notify({ tone: "bad", message: "Nothing was replaced: a copy of your current data could not be saved first. Export a backup, then restore again." });
  return false;
}
