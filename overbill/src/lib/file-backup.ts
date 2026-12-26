"use client";
import { markBackedUp } from "./backup";
import { vaultEnabled } from "./data/vault-session";
import { kvDelete, kvGet, kvSet } from "./data/idb-mirror";

/**
 * Optional automatic backup to a file the person picks (File System Access API, Chromium browsers). Browser storage can be
 * cleared or evicted; a file in a folder they control cannot. The file is the same plain JSON as "Download backup", so it
 * should live somewhere private. The chosen file handle is the only thing remembered, never any invoice data outside the file.
 */
const HANDLE_KEY = "backup-file-handle";

type Perm = "granted" | "denied" | "prompt";
type Handle = { name: string; createWritable: () => Promise<{ write: (d: string) => Promise<void>; close: () => Promise<void> }>; queryPermission?: (o: { mode: "readwrite" }) => Promise<Perm>; requestPermission?: (o: { mode: "readwrite" }) => Promise<Perm> };
type Picker = (o: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<Handle>;

export const fileBackupSupported = () => typeof window !== "undefined" && typeof (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker === "function";

export async function currentBackupFile(): Promise<{ name: string; ready: boolean } | null> {
  const h = await kvGet<Handle>(HANDLE_KEY);
  if (!h) return null;
  return { name: h.name, ready: (await h.queryPermission?.({ mode: "readwrite" })) === "granted" };
}

async function write(h: Handle, json: string) {
  if (vaultEnabled()) throw new Error("Automatic file backup is off while the lock is on, because the file would not be encrypted. Use an encrypted backup instead.");
  const w = await h.createWritable();
  await w.write(json);
  await w.close();
  markBackedUp();
}

/** Needs a click: asks where to save, then writes the first copy straight away. */
export async function chooseBackupFile(json: string): Promise<string> {
  const pick = (window as unknown as { showSaveFilePicker: Picker }).showSaveFilePicker;
  const h = await pick({ suggestedName: "overbill-backup.json", types: [{ description: "Overbill backup", accept: { "application/json": [".json"] } }] });
  await kvSet(HANDLE_KEY, h);
  await write(h, json);
  return h.name;
}

/** Needs a click after the browser has been closed: the browser asks again before it lets a page write to a file. */
export async function reconnectBackupFile(json: string): Promise<boolean> {
  const h = await kvGet<Handle>(HANDLE_KEY);
  if (!h || (await h.requestPermission?.({ mode: "readwrite" })) !== "granted") return false;
  await write(h, json);
  return true;
}

export const stopBackupFile = () => kvDelete(HANDLE_KEY);

let writeQueue: Promise<void> = Promise.resolve();
/** True once a backup written by this page held real bills: emptying the book afterwards is the person's deletion, so it must reach the file. */
let backedUpRealBills = false;
/** Runs after every saved change. Silently does nothing if no file was chosen or the browser needs permission again. */
/** `data` may be a function, so a large book is only turned into text once there is a file to write it to. */
export async function writeBackupFile(data: string | (() => string)): Promise<void> {
  if (vaultEnabled()) return;
  const task = writeQueue.then(async () => {
    const h = await kvGet<Handle>(HANDLE_KEY);
    if (!h || (await h.queryPermission?.({ mode: "readwrite" })) !== "granted") return;
    const json = typeof data === "string" ? data : data();
    const [{ readWorkspace, workspaceFile }, { subActions }, { getMoneyState }, { leverageSnapshot }] = await Promise.all([
      import("./guard/sovereignty"), import("./subs/store"), import("./money/store"), import("./leverage-store"),
    ]);
    const ws = readWorkspace(json), state = ws ? JSON.parse(ws.state) : JSON.parse(json);
    // Never replace a backup by itself with a copy that holds none of the person's bills: that is what an erase or a sample reset looks like.
    const hasReal = Array.isArray(state?.invoices) && state.invoices.some((i: { source?: string }) => i?.source !== "demo");
    if (!hasReal && !backedUpRealBills) return;
    await write(h, workspaceFile(state, subActions.read(), getMoneyState(), leverageSnapshot()));
    backedUpRealBills = hasReal;
  });
  writeQueue = task.catch(() => {});
  await task;
}
