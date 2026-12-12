import { parseStoredState } from "./validate-state";
import type { AppState } from "../types";

/**
 * A save cut short (storage full, tab closed mid-write) is valid JSON up to some point. This closes what was left open and
 * drops the half-written last element, then lets the normal validator decide what survives. Nothing is guessed: a value is kept
 * only if it was written out completely. The damaged text itself is never touched.
 */
export interface Salvage { state: AppState; json: string; dropped: number; cutAt: number; /** Top-level sections the cut-off took with it. They start empty (or default) and must be re-entered or re-imported. */ lost: string[] }
const LISTS = ["invoices", "vendors", "contractRates", "recovery"] as const;

export function salvageTruncated(raw: string): Salvage | null {
  if (raw.length < 2 || raw.length > 50_000_000) return null;
  // Walk once, remembering every position where a complete element ended (a comma or an opening bracket) and the brackets open there.
  const stack: string[] = [];
  let inStr = false, esc = false;
  const marks: { at: number; open: string }[] = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === "{" || c === "[") { stack.push(c === "{" ? "}" : "]"); marks.push({ at: i + 1, open: stack.join("") }); }
    else if (c === "}" || c === "]") { if (stack.pop() !== c) return null; if (stack.length) marks.push({ at: i + 1, open: stack.join("") }); }
    else if (c === ",") marks.push({ at: i, open: stack.join("") });
  }
  if (!stack.length && !inStr) return null; // not truncated: whatever is wrong is not a cut-off
  // Newest cut first: the longer the kept text, the more survives.
  for (let k = marks.length - 1; k >= 0 && k >= marks.length - 40; k--) {
    const m = marks[k];
    const head = raw.slice(0, m.at).replace(/,\s*$/, "");
    const json = head + [...m.open].reverse().join("");
    let obj: unknown;
    try { obj = JSON.parse(json); } catch { continue; }
    if (typeof obj !== "object" || obj === null || Array.isArray(obj) || (obj as Record<string, unknown>).version !== 1) continue;
    const o = obj as Record<string, unknown>, lost: string[] = [];
    for (const k of LISTS) if (!Array.isArray(o[k])) { o[k] = []; lost.push(k); }
    if (typeof o.settings !== "object" || o.settings === null) lost.push("settings");
    if (!Array.isArray(o.invoices) || !(o.invoices as unknown[]).length) continue; // nothing of value was written out
    const fixed = JSON.stringify(o);
    const p = parseStoredState(fixed);
    if (p) return { state: p.state, json: fixed, dropped: p.dropped, cutAt: m.at, lost };
  }
  return null;
}
