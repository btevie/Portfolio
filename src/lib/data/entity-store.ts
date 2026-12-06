import type { AppState } from "../types";

/**
 * Large-data storage. When the saved data outgrows what localStorage can hold (about 5 MB), it moves to IndexedDB as one
 * record per invoice, vendor, case and so on. A save then writes only the records that changed, so the cost no longer grows
 * with the size of the history. The pure functions below decide what to write and put the pieces back together.
 */
export const COLLECTIONS = ["vendors", "invoices", "contractRates", "recovery", "credits"] as const;
type Collection = (typeof COLLECTIONS)[number];
type Rec = { id: string };

export interface Plan { puts: [string, unknown][]; deletes: string[] }

const keyOf = (c: Collection, id: string) => `${c}:${id}`;

/** The small remainder: everything that is not a long list, plus the order of each list. */
function metaOf(s: AppState) {
  const rest: Record<string, unknown> = { ...s };
  const order: Record<string, string[]> = {};
  for (const c of COLLECTIONS) { order[c] = (s[c] as Rec[]).map((r) => r.id); delete rest[c]; }
  return { ...rest, __order: order };
}

/** What must change on disk to go from `prev` to `next`. Records are compared by reference: the store never mutates them. */
export function planSave(prev: AppState | null, next: AppState): Plan {
  const puts: [string, unknown][] = [];
  const deletes: string[] = [];
  for (const c of COLLECTIONS) {
    const before = new Map((prev ? (prev[c] as Rec[]) : []).map((r) => [r.id, r]));
    const seen = new Set<string>();
    for (const r of next[c] as Rec[]) {
      seen.add(r.id);
      if (before.get(r.id) !== r) puts.push([keyOf(c, r.id), r]);
    }
    for (const id of before.keys()) if (!seen.has(id)) deletes.push(keyOf(c, id));
  }
  puts.push(["meta", metaOf(next)]);
  return { puts, deletes };
}

/** Puts a state back together from stored records. Returns null when there is no meta record. */
export function assemble(get: (key: string) => unknown): unknown | null {
  const meta = get("meta") as ({ __order?: Record<string, string[]> } & Record<string, unknown>) | undefined;
  if (!meta || typeof meta !== "object") return null;
  const { __order, ...rest } = meta;
  const out: Record<string, unknown> = { ...rest };
  for (const c of COLLECTIONS) out[c] = (__order?.[c] ?? []).map((id) => get(keyOf(c, id))).filter((r) => r !== undefined);
  return out;
}

// ---- IndexedDB plumbing ----
const DB = "overbill-entities";
const STORE = "rec";
const open = () => new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open(DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore(STORE);
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

let last: AppState | null = null; // what is on disk after the latest finished write
let queue: Promise<void> = Promise.resolve();

/** Writes run one after another, each planned against what the one before it wrote. Rejects if this write failed, so nobody deletes the other copy of data that never arrived. */
export function entitySave(next: AppState): Promise<void> {
  const run = queue.then(async () => {
    const plan = planSave(last, next);
    const db = await open();
    try {
      await new Promise<void>((resolve, reject) => {
        const t = db.transaction(STORE, "readwrite");
        const s = t.objectStore(STORE);
        plan.deletes.forEach((k) => s.delete(k));
        plan.puts.forEach(([k, v]) => s.put(v, k));
        t.oncomplete = () => resolve();
        t.onabort = () => reject(t.error ?? new Error("IndexedDB transaction aborted"));
      });
      last = next;
    } finally { db.close(); }
  });
  queue = run.catch(() => { /* the next save plans again from `last`, so nothing is lost for good */ });
  return run;
}

/** Resolves once every queued write has finished (failed or not), so a page change cannot cut the last edit short. */
export const entityIdle = (): Promise<void> => queue;

/** Everything stored, reassembled (still unvalidated), or null if nothing is there. */
export async function entityLoad(): Promise<unknown | null> {
  const db = await open();
  try {
    const all = await new Promise<Map<string, unknown>>((resolve, reject) => {
      const m = new Map<string, unknown>();
      const req = db.transaction(STORE, "readonly").objectStore(STORE).openCursor();
      req.onsuccess = () => { const c = req.result; if (c) { m.set(String(c.key), c.value); c.continue(); } else resolve(m); };
      req.onerror = () => reject(req.error);
    });
    return assemble((k) => all.get(k));
  } finally { db.close(); }
}

/** True once this tab holds what is stored here. Until then big data must not be saved over. */
let loaded = false;
export const isLoaded = () => loaded;
export const markLoaded = () => { loaded = true; };

/** Tell the writer what is already on disk (after a load) so the next save sends only changes. */
export const entityKnows = (s: AppState) => { last = s; };

/** Rejects if the records could not be removed, so a caller that promises "no unencrypted copy" can say otherwise. */
export function entityClear(): Promise<void> {
  last = null;
  if (typeof indexedDB === "undefined") return Promise.resolve();
  const run = queue.then(async () => {
    const db = await open();
    try { await new Promise<void>((res, rej) => { const t = db.transaction(STORE, "readwrite"); t.objectStore(STORE).clear(); t.oncomplete = () => { last = null; res(); }; t.onabort = () => rej(t.error); }); }
    finally { db.close(); }
  });
  queue = run.catch(() => { /* later writes still run */ });
  return run;
}
