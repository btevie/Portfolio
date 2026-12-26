import { auditCached } from "./fast-path";
import { auditAll, today, type Audits } from "../data/selectors";
import type { AppState, Invoice } from "../types";
import type { AuditContext, AuditResult } from "./types";

/**
 * Runs the full audit in a dedicated Web Worker so the heavy quant stage never blocks input. A cache hit is answered at once on the
 * main thread. Without Worker support (Node, tests, old browsers) or if the worker fails, the same audit runs on the main thread.
 */
let worker: Worker | null = null, broken = false, nextId = 1;
const pending = new Map<number, { ok: (v: never) => void; fail: (e: Error) => void }>();
type Out = { ok: boolean; value?: AuditResult; error?: string };
export const offThreadStats = { worker: 0, fallback: 0 };

function get(): Worker | null {
  if (broken || typeof Worker === "undefined" || typeof window === "undefined") return null;
  if (worker) return worker;
  try {
    const w = new Worker(new URL("./audit.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<{ id: number; ok?: boolean; value?: unknown; error?: string; results?: Out[] }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.results) p.ok(e.data.results as never); else if (e.data.ok) p.ok(e.data.value as never); else p.fail(new Error(e.data.error));
    };
    w.onerror = () => { broken = true; worker = null; w.terminate(); for (const p of pending.values()) p.fail(new Error("worker")); pending.clear(); };
    return (worker = w);
  } catch { broken = true; return null; }
}

export async function auditOffThread(invoice: Invoice, ctx: AuditContext): Promise<AuditResult> {
  const w = get();
  if (w) {
    try {
      const id = nextId++;
      const r = await new Promise<AuditResult>((ok, fail) => { pending.set(id, { ok: ok as (v: never) => void, fail }); try { w.postMessage({ id, invoice, ctx }); } catch (e) { pending.delete(id); fail(e as Error); } });
      offThreadStats.worker++;
      return r;
    } catch { /* fall back below */ }
  }
  offThreadStats.fallback++;
  return auditCached(invoice, ctx);
}

/** The full audit of every bill, computed in the worker. Same fallback as above: on the main thread when no worker is available. */
export async function auditStateOffThread(state: AppState): Promise<Audits> {
  const w = get();
  if (w) {
    try {
      const id = nextId++, asOf = today();
      const r = await new Promise<Audits>((ok, fail) => { pending.set(id, { ok: ok as (v: never) => void, fail }); try { w.postMessage({ id, kind: "state", state, asOf }); } catch (e) { pending.delete(id); fail(e as Error); } });
      offThreadStats.worker++;
      return r;
    } catch { /* fall back below */ }
  }
  offThreadStats.fallback++;
  return auditAll(state);
}

/** Largest number of bills sent in one message: big enough to share the history copy, small enough to keep each reply quick. */
export const BATCH_SIZE = 40;

/**
 * Audits many bills with one message per chunk instead of one per bill. Results come back in input order. A bill the worker could not
 * audit (or any failure of the worker) is audited on the main thread, so the answer is always complete.
 */
export async function auditBatchOffThread(items: { invoice: Invoice; ctx: AuditContext }[]): Promise<AuditResult[]> {
  const out: AuditResult[] = new Array(items.length);
  const w = get();
  for (let at = 0; at < items.length; at += BATCH_SIZE) {
    const chunk = items.slice(at, at + BATCH_SIZE);
    let results: Out[] | null = null;
    if (w) {
      try {
        const id = nextId++;
        results = (await new Promise<AuditResult | Out[]>((ok, fail) => { pending.set(id, { ok: ok as (v: never) => void, fail }); try { w.postMessage({ id, batch: chunk }); } catch (e) { pending.delete(id); fail(e as Error); } })) as Out[];
        offThreadStats.worker++;
      } catch { results = null; }
    }
    chunk.forEach((it, k) => {
      const r = results?.[k];
      if (r?.ok && r.value) out[at + k] = r.value; else { offThreadStats.fallback++; out[at + k] = auditCached(it.invoice, it.ctx); }
    });
  }
  return out;
}
