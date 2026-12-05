/** A small local log and storage report for debugging. Kept for this tab only (sessionStorage); nothing is sent anywhere. */
import { safeJsonParse } from "./safe-json";

const KEY = "overbill:diag";
export const MAX_LOG = 30;
export interface LogEntry { at: string; kind: "error" | "rejection" | "save"; message: string }

/** Short and single-line, with quoted text, emails and long numbers removed: error messages can echo bill contents. */
export function scrub(message: string): string {
  return message.replace(/\s+/g, " ").replace(/(["'`])(?:(?!\1).){3,}\1/g, "$1…$1").replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[email]").replace(/\d{5,}/g, "[number]").slice(0, 200);
}

export function readLog(): LogEntry[] {
  try {
    const v: unknown = safeJsonParse(window.sessionStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((e): e is LogEntry => !!e && typeof e.at === "string" && typeof e.message === "string" && typeof e.kind === "string").slice(-MAX_LOG) : [];
  } catch { return []; }
}

export function logEvent(kind: LogEntry["kind"], message: string): void {
  try { window.sessionStorage.setItem(KEY, JSON.stringify([...readLog(), { at: new Date().toISOString(), kind, message: scrub(message) }].slice(-MAX_LOG))); }
  catch { /* a debugging aid must never break the app */ }
}

export function clearLog(): void { try { window.sessionStorage.removeItem(KEY); } catch { /* ignore */ } }

let installed = false;
export function installErrorLog(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (e) => logEvent("error", e.message || "Unknown error"));
  window.addEventListener("unhandledrejection", (e) => { const r: unknown = e.reason; logEvent("rejection", r instanceof Error ? `${r.name}: ${r.message}` : String(r)); });
}

export interface KeyUsage { key: string; bytes: number }
/** Bytes per Overbill key (UTF-16, which is how browsers count localStorage). Sizes only, never values. */
export function storageUsage(store: Pick<Storage, "length" | "key" | "getItem">): KeyUsage[] {
  const out: KeyUsage[] = [];
  for (let n = 0; n < store.length; n++) {
    const key = store.key(n);
    if (key?.startsWith("overbill")) out.push({ key, bytes: (key.length + (store.getItem(key)?.length ?? 0)) * 2 });
  }
  return out.sort((a, b) => b.bytes - a.bytes);
}

export const formatBytes = (n: number) => !Number.isFinite(n) || n < 0 ? "unknown" : n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`;
