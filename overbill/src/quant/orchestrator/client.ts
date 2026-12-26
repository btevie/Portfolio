"use client";
import { cached, keep } from "./cache";
import { inputHash } from "./key";
import { AuditCancelled, runQuantAuditYielding, stopIf } from "./run";
import { QUANT_ENGINE_VERSION } from "./version";
import type { QuantAuditInput, QuantAuditResult } from "./types";

/**
 * Cache first, then the worker, then the page's own thread. One job at a time matters here (the bill being looked at),
 * so cancelling a running job ends the worker: switching bills quickly never leaves a queue of stale work behind.
 */
export const WORKER_TIMEOUT_MS = 30_000;
export const auditStats = { cache: 0, worker: 0, fallback: 0, cancelled: 0 };

type Reply = { id: number; ok: boolean; value?: QuantAuditResult; error?: string };
type Job = { done: (r: QuantAuditResult) => void; fail: (e: Error) => void };
let worker: Worker | null = null, broken = false, nextId = 1;
const jobs = new Map<number, Job>();

function drop(why: string) {
  worker?.terminate(); worker = null;
  const waiting = [...jobs.values()]; jobs.clear();
  for (const j of waiting) j.fail(new Error(why));
}

function get(): Worker | null {
  if (broken || typeof Worker === "undefined" || typeof window === "undefined") return null;
  if (worker) return worker;
  try {
    const w = new Worker(new URL("./quant.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<Reply>) => {
      const j = jobs.get(e.data.id);
      if (!j) return;
      jobs.delete(e.data.id);
      if (e.data.ok && e.data.value) j.done(e.data.value); else j.fail(new Error(e.data.error));
    };
    w.onerror = () => { broken = true; drop("worker"); };
    return (worker = w);
  } catch { broken = true; return null; }
}

function inWorker(w: Worker, input: QuantAuditInput, hash: string, signal?: AbortSignal): Promise<QuantAuditResult> {
  const id = nextId++;
  return new Promise<QuantAuditResult>((resolve, reject) => {
    const end = () => { clearTimeout(timer); signal?.removeEventListener("abort", abort); };
    const abort = () => {
      if (!jobs.delete(id)) return;
      end(); reject(new AuditCancelled());
      if (!jobs.size) drop("cancelled"); // nothing else is waiting on it
    };
    const timer = setTimeout(() => { if (jobs.has(id)) drop("timeout"); }, WORKER_TIMEOUT_MS);
    jobs.set(id, { done: (r) => { end(); resolve(r); }, fail: (e) => { end(); reject(e); } });
    signal?.addEventListener("abort", abort, { once: true });
    try { w.postMessage({ id, input, hash }); } catch (e) { jobs.delete(id); end(); reject(e as Error); }
  });
}

export async function auditBill(input: QuantAuditInput, signal?: AbortSignal): Promise<QuantAuditResult> {
  try {
    stopIf(signal);
    const hash = inputHash(input);
    const hit = await cached(hash, QUANT_ENGINE_VERSION);
    stopIf(signal);
    if (hit) { auditStats.cache++; return hit; }
    let out: QuantAuditResult | null = null;
    const w = get();
    if (w) {
      try { out = await inWorker(w, input, hash, signal); auditStats.worker++; }
      catch (e) { if (e instanceof AuditCancelled) throw e; stopIf(signal); }
    }
    if (!out) { out = await runQuantAuditYielding(input, signal, undefined, hash); auditStats.fallback++; }
    stopIf(signal);
    void keep(out);
    return out;
  } catch (e) {
    if (e instanceof AuditCancelled) auditStats.cancelled++;
    throw e;
  }
}
