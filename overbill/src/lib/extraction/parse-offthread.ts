import { parseEml, type EmlContent } from "./eml";

/**
 * Runs the email parser in a dedicated Web Worker so a big file or a batch never freezes the page. Without Worker
 * support (tests, very old browsers) or if the worker cannot start, the same parser runs on the main thread instead.
 * The worker is created on first use, so none of this loads with the landing page or the dashboard.
 */
let worker: Worker | null = null;
let broken = false;
let nextId = 1;
const pending = new Map<number, { ok: (v: never) => void; fail: (e: Error) => void }>();

function get(): Worker | null {
  if (broken || typeof Worker === "undefined" || typeof window === "undefined") return null;
  if (worker) return worker;
  try {
    const w = new Worker(new URL("./parse.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<{ id: number; ok: boolean; value?: never; error?: string }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.ok(e.data.value as never); else p.fail(new Error(e.data.error));
    };
    w.onerror = () => { broken = true; worker = null; w.terminate(); for (const p of pending.values()) p.fail(new Error("worker")); pending.clear(); };
    worker = w;
    return w;
  } catch { broken = true; return null; }
}

/** How long one parse may run before the worker is destroyed. A parse that never returns must not hold the page, or the next file, hostage. */
export const PARSE_TIMEOUT_MS = 20_000;
export class ParseTimeout extends Error { constructor() { super("Reading this file took too long, so it was stopped."); } }

function call<T>(msg: object, transfer: Transferable[] = [], timeoutMs = PARSE_TIMEOUT_MS): Promise<T> | null {
  const w = get();
  if (!w) return null;
  const id = nextId++;
  return new Promise<T>((ok, fail) => {
    // Watchdog: on expiry the worker is terminated and forgotten (the next call starts a fresh one) and every waiting call is released.
    const timer = setTimeout(() => {
      if (!pending.has(id)) return;
      w.terminate(); if (worker === w) worker = null;
      for (const p of pending.values()) p.fail(new ParseTimeout());
      pending.clear();
    }, timeoutMs);
    pending.set(id, { ok: ((v: never) => { clearTimeout(timer); ok(v as T); }) as (v: never) => void, fail: (e) => { clearTimeout(timer); fail(e); } });
    w.postMessage({ id, ...msg }, transfer);
  });
}

export async function parseEmlOffThread(data: ArrayBuffer): Promise<EmlContent> {
  // A copy goes to the worker so the caller's buffer survives (a PDF attachment may be needed afterwards).
  const copy = data.slice(0);
  try { const r = call<EmlContent>({ kind: "eml", data: copy }, [copy]); if (r) return await r; } catch (e) { if (e instanceof ParseTimeout) throw e; /* a crash, not a hang: fall back below */ }
  return parseEml(data);
}

