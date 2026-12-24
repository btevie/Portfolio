import { kvDelete, kvGet, kvKeys, kvSet } from "../data/idb-mirror";
import { newId } from "../ids";

/** A bill that was added but not yet checked: a file (with any further pages), or pasted text. */
export interface KeptBill { name: string; type: string; blob?: Blob; text?: string; csvText?: string; medical?: boolean; pages?: File[]; readNotes?: string[]; confirmTotal?: boolean }

const PREFIX = "intake-files";
const mine = `${PREFIX}:${newId()}`;
const locks = () => (typeof navigator === "undefined" ? undefined : navigator.locks);
let holding = false;

/** Each tab keeps its own record and holds a lock on it while it is open, so another tab can tell a live record from an abandoned one. */
function hold() {
  if (holding) return;
  holding = true;
  void locks()?.request(mine, () => new Promise<void>(() => {}));
}

export async function keepIntake(bills: KeptBill[]): Promise<void> {
  if (!bills.length) { await kvDelete(mine); return; }
  hold();
  await kvSet(mine, bills);
}

const allKeys = async () => (await kvKeys()).filter((k) => k === PREFIX || k.startsWith(`${PREFIX}:`));

/**
 * Takes over what is unfinished: records of closed tabs, and this tab's own (the upload screen was left and reopened).
 * One tab at a time, and the bills are written under this tab before the old records go, so a crash in between loses nothing.
 */
export async function claimAbandonedIntake(): Promise<KeptBill[]> {
  const take = async () => {
    const keys = await allKeys(); // listed before asking who is alive: a tab that appears in between is not in this list
    const live = new Set((await locks()?.query())?.held?.map((l) => l.name) ?? []);
    const out: KeptBill[] = [], old: string[] = [];
    for (const key of keys) {
      if (key !== mine && live.has(key)) continue;
      const found = await kvGet<KeptBill[]>(key);
      if (key !== mine) old.push(key);
      if (Array.isArray(found)) out.push(...found.filter((f) => f && typeof f.name === "string" && (f.blob instanceof Blob || typeof f.text === "string" || typeof f.csvText === "string")));
    }
    if (out.length) { hold(); await kvSet(mine, out); }
    for (const key of old) await kvDelete(key);
    return out;
  };
  const l = locks();
  return l ? l.request(`${PREFIX}-claim`, take) : take();
}

/** Erasing and locking remove every tab's record. */
export async function clearIntake(): Promise<void> {
  for (const key of await allKeys()) await kvDelete(key);
}
