/** Where sealed records live. Records here are always ciphertext; the metadata fields are not secret. */
export interface StoredRecord { id: string; kind: "meta" | "bill" | "blob"; v: number; iterations?: number; salt?: string; iv: string; data: string }
export interface RecordStore {
  get(id: string): Promise<StoredRecord | undefined>;
  put(r: StoredRecord): Promise<void>;
  delete(id: string): Promise<void>;
  all(): Promise<StoredRecord[]>;
  clear(): Promise<void>;
}

export function memoryStore(): RecordStore & { raw: Map<string, StoredRecord> } {
  const raw = new Map<string, StoredRecord>();
  return { raw, get: async (id) => raw.get(id), put: async (r) => void raw.set(r.id, structuredClone(r)), delete: async (id) => void raw.delete(id), all: async () => [...raw.values()].map((r) => structuredClone(r)), clear: async () => raw.clear() };
}

/** IndexedDB store of its own (`overbill-medical`), separate from the app's other data. */
export function idbStore(name = "overbill-medical"): RecordStore {
  const open = () => new Promise<IDBDatabase>((ok, fail) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("records", { keyPath: "id" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error ?? new Error("IndexedDB is not available."));
  });
  const run = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await open();
    try { return await new Promise<T>((ok, fail) => { const t = db.transaction("records", mode), q = f(t.objectStore("records")); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => fail(t.error ?? new Error("IndexedDB write failed.")); }); }
    finally { db.close(); }
  };
  return {
    get: (id) => run("readonly", (s) => s.get(id) as IDBRequest<StoredRecord | undefined>),
    put: async (r) => void (await run("readwrite", (s) => s.put(r))),
    delete: async (id) => void (await run("readwrite", (s) => s.delete(id))),
    all: () => run("readonly", (s) => s.getAll() as IDBRequest<StoredRecord[]>),
    clear: async () => void (await run("readwrite", (s) => s.clear())),
  };
}
