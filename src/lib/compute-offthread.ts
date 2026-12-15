import { analyzeCsv, readSavedMaps, type CsvAnalysis } from "./extraction/csv-map";
import { runRecon, type ReconInput } from "./recon";

/**
 * Runs large reconciliations and big CSV analyses in a dedicated Web Worker so the page keeps answering taps while they run.
 * Same answers as the main-thread functions (they are the same code). Without Worker support, or if the worker fails or hangs,
 * the work runs on the main thread instead, so the result is always complete.
 */
let worker: Worker | null = null, broken = false, nextId = 1;
const pending = new Map<number, { ok: (v: never) => void; fail: (e: Error) => void }>();
export const computeStats = { worker: 0, fallback: 0 };
export const COMPUTE_TIMEOUT_MS = 30_000;
/** Below these sizes the work is a few milliseconds, so it stays on the page's thread with no "checking" flicker. */
export const RECON_WORKER_MIN = 400, CSV_WORKER_MIN = 200_000;

export const reconIsHeavy = (i: ReconInput) => i.state.invoices.length >= RECON_WORKER_MIN || i.statements.reduce((n, s) => n + s.lines.length, 0) >= RECON_WORKER_MIN;

function drop(w: Worker, why: string) { if (worker === w) worker = null; w.terminate(); for (const p of pending.values()) p.fail(new Error(why)); pending.clear(); }

function get(): Worker | null {
  if (broken || typeof Worker === "undefined" || typeof window === "undefined") return null;
  if (worker) return worker;
  try {
    const w = new Worker(new URL("./compute.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<{ id: number; ok: boolean; value?: never; error?: string }>) => {
      const p = pending.get(e.data.id); if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.ok(e.data.value as never); else p.fail(new Error(e.data.error));
    };
    w.onerror = () => { broken = true; drop(w, "worker"); };
    return (worker = w);
  } catch { broken = true; return null; }
}

function call<T>(msg: object, fallback: () => T, timeoutMs = COMPUTE_TIMEOUT_MS): Promise<T> {
  const w = get();
  if (!w) { computeStats.fallback++; return Promise.resolve(fallback()); }
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => { if (pending.has(id)) drop(w, "timeout"); }, timeoutMs);
    const done = (v: T) => { clearTimeout(timer); resolve(v); };
    // If the fallback itself throws, the caller hears about it instead of waiting for ever.
    const fallBack = () => { computeStats.fallback++; try { done(fallback()); } catch (e) { clearTimeout(timer); reject(e); } };
    pending.set(id, { ok: (v) => { computeStats.worker++; done(v as T); }, fail: fallBack });
    try { w.postMessage({ id, ...msg }); } catch { pending.delete(id); fallBack(); }
  });
}

export const runReconOffThread = (input: ReconInput) => call<ReturnType<typeof runRecon>>({ kind: "recon", input }, () => runRecon(input));

export function analyzeCsvOffThread(text: string): Promise<CsvAnalysis> {
  const saved = readSavedMaps();
  if (text.length < CSV_WORKER_MIN) return Promise.resolve(analyzeCsv(text, saved));
  return call<CsvAnalysis>({ kind: "csv", text, saved }, () => analyzeCsv(text, saved));
}
