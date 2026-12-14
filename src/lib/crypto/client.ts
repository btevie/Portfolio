import { KeyStore, type KeySpec } from "./key-store";

/**
 * Talks to the crypto worker. Same interface either way: if Workers are unavailable (tests, very old browsers) or the worker
 * cannot start, the identical KeyStore runs inline instead. Callers only ever see integer handles.
 */
let worker: Worker | null = null;
let broken = false;
/** True once the worker has handed out a key handle. From then on we never fall back to inline: those handles would be meaningless there. */
let issued = false;
/** Rejected into calls that were waiting when the worker failed to start (as opposed to a real crypto error). */
class WorkerStartFailed extends Error { constructor() { super("The crypto worker could not start."); this.name = "WorkerStartFailed"; } }
let nextId = 1;
const pending = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
const inline = new KeyStore();

function get(): Worker | null {
  if (broken || typeof Worker === "undefined" || typeof window === "undefined") return null;
  if (worker) return worker;
  try {
    const w = new Worker(new URL("./crypto.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<{ id: number; ok: boolean; value?: unknown; error?: string }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.ok(e.data.value); else p.fail(new Error(e.data.error));
    };
    // A script that fails to load reports here, after the constructor has already succeeded. Before any handle exists, switch to the inline store.
    w.onerror = () => { broken = true; worker = null; w.terminate(); if (!issued) mode = "inline"; for (const p of pending.values()) p.fail(new WorkerStartFailed()); pending.clear(); };
    worker = w;
    return w;
  } catch { broken = true; return null; }
}

const need = <T>(p: Promise<T> | null): Promise<T> => p ?? Promise.reject(new Error("The crypto worker is not available."));

function call<T>(msg: object, transfer: Transferable[] = []): Promise<T> | null {
  const w = get();
  if (!w) return null;
  const id = nextId++;
  return new Promise<T>((ok, fail) => { pending.set(id, { ok: ok as (v: unknown) => void, fail }); w.postMessage({ id, ...msg }, transfer); });
}

/** Handles are only valid for the place that made them, so once a worker has been used we never silently continue inline with an old handle. */
let mode: "worker" | "inline" | null = null;
const inWorker = () => (mode ??= get() ? "worker" : "inline") === "worker";

export const cryptoClient = {
  /** True when keys live in the worker rather than on the page thread. */
  get isolated() { return inWorker(); },
  async derive(spec: KeySpec): Promise<number> {
    if (inWorker()) {
      // Secrets are copied into the worker; the page's copy of a PRF secret is zeroed by the caller after this resolves.
      const transfer: Transferable[] = [];
      const copy: KeySpec = spec.kind === "prf" ? { ...spec, secret: spec.secret.slice(), salt: spec.salt.slice() } : { ...spec, salt: spec.salt.slice() };
      if (copy.kind === "prf") transfer.push(copy.secret.buffer);
      try {
        const h = await need(call<number>({ op: "derive", spec: copy }, transfer));
        issued = true;
        return h;
      } catch (e) {
        // The worker never started and nothing was issued: the same key store runs inline instead (the caller's secret is still intact here).
        if (e instanceof WorkerStartFailed && !issued) return await inline.derive(spec);
        throw e;
      } finally { if (spec.kind === "prf") spec.secret.fill(0); }
    }
    return inline.derive(spec);
  },
  async encrypt(handle: number, plaintext: string, aad: Uint8Array | null): Promise<{ iv: Uint8Array; data: Uint8Array }> {
    return inWorker() ? need(call<{ iv: Uint8Array; data: Uint8Array }>({ op: "encrypt", handle, plaintext, aad })) : inline.encrypt(handle, plaintext, aad);
  },
  async decrypt(handle: number, iv: Uint8Array, data: Uint8Array, aad: Uint8Array | null): Promise<string> {
    return inWorker() ? need(call<string>({ op: "decrypt", handle, iv: iv.slice(), data: data.slice(), aad })) : inline.decrypt(handle, iv, data, aad);
  },
  async drop(handle: number): Promise<void> { if (inWorker()) await need(call({ op: "drop", handle })); else inline.drop(handle); },
  async clear(): Promise<void> { if (inWorker()) await need(call({ op: "clear" })); else inline.clear(); },
};
export type { KeySpec };
