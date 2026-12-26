/**
 * Panic lock and wipe. "lock" forgets the key and the decrypted copy in memory at once, without waiting for a save.
 * "selected" also removes the chosen groups from this browser; "all" removes everything Overbill keeps here.
 * Nothing leaves the device. Storage that cannot be cleared is reported, never hidden.
 */
export type PanicScope = "lock" | "selected" | "all";
export type WipeGroup = "data" | "sealed" | "password" | "settings";

/** Which stored keys belong to which group. A key is matched by exact name or by `name:` / `name-` prefix. */
export const GROUP_KEYS: Record<WipeGroup, string[]> = {
  data: ["overbill:v1", "overbill:big", "overbill:snapshot", "overbill:rolling", "overbill:undo", "overbill:subs:v1", "overbill:money:v1", "overbill:chain", "overbill:corrupt", "overbill:schema", "overbill:recon", "overbill-ws"],
  sealed: ["overbill:vault"],
  password: ["overbill:pw", "overbill:signed-in"],
  settings: [],
};
const matches = (key: string, names: string[]) => names.some((n) => key === n || key.startsWith(`${n}:`) || key.startsWith(`${n}-`));
const ours = (key: string) => key.startsWith("overbill:") || key.startsWith("overbill.") || key.startsWith("overbill-ws:");

export interface PanicDeps {
  /** Drops the key and the decrypted state held in memory. Must not wait for a save. */
  dropMemory: () => void;
  storage: Pick<Storage, "length" | "key" | "removeItem">;
  session?: Pick<Storage, "clear">;
  /** Clears the IndexedDB copies (snapshot, mirror, big records, sealed copy). Resolves false when something stayed. */
  clearIdb?: () => Promise<boolean>;
  /** Clears only the sealed copy, for a wipe that ticks the lock but not the data. */
  clearSealed?: () => Promise<boolean>;
}
export interface PanicReport { memory: true; removed: string[]; idbCleared: boolean | null; failed: string[] }

export async function panic(scope: PanicScope, groups: WipeGroup[], deps: PanicDeps): Promise<PanicReport> {
  deps.dropMemory(); // first, and unconditionally: the rest can fail without leaving the key in memory
  const report: PanicReport = { memory: true, removed: [], idbCleared: null, failed: [] };
  if (scope === "lock") return report;
  const chosen = scope === "all" ? null : new Set(groups);
  const keys: string[] = [];
  try { for (let i = 0; i < deps.storage.length; i++) { const k = deps.storage.key(i); if (k && ours(k)) keys.push(k); } } catch { report.failed.push("storage"); }
  const known = Object.values(GROUP_KEYS).flat();
  for (const k of keys) {
    const inGroup = (g: WipeGroup) => (g === "settings" ? !matches(k, known) : matches(k, GROUP_KEYS[g]));
    if (chosen && ![...chosen].some(inGroup)) continue;
    try { deps.storage.removeItem(k); report.removed.push(k); } catch { report.failed.push(k); }
  }
  if (!chosen) { try { deps.session?.clear(); } catch { report.failed.push("session"); } }
  const clear = !chosen || chosen.has("data") ? deps.clearIdb : chosen.has("sealed") ? deps.clearSealed : undefined;
  if (clear) {
    try { report.idbCleared = await clear(); } catch { report.idbCleared = false; }
    if (report.idbCleared === false) report.failed.push("indexeddb");
  }
  return report;
}
