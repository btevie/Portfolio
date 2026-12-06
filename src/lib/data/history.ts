import type { AppState } from "../types";

/**
 * Undo / redo over immutable state. An entry remembers which top-level keys one change touched. It can only be reversed while
 * those keys still hold exactly what the change left there, so undo never silently wipes something newer.
 */
interface Entry { label: string; keys: (keyof AppState)[]; before: AppState; after: AppState }
export type Step = { ok: true; state: AppState; label: string } | { ok: false; reason: "empty" | "stale" };

const LIMIT = 50;
let past: Entry[] = [];
let future: Entry[] = [];

export function clearHistory() { past = []; future = []; }

/** Applies a change that is not the person's own (such as background enrichment) to every remembered state, so Undo and Redo still line up with the data. */
export function rebase(map: (s: AppState) => AppState) {
  const move = (e: Entry): Entry => ({ ...e, before: map(e.before), after: map(e.after) });
  past = past.map(move); future = future.map(move);
}

export function record(label: string, before: AppState, after: AppState) {
  const keys = ([...new Set([...Object.keys(before), ...Object.keys(after)])] as (keyof AppState)[]).filter((k) => before[k] !== after[k]);
  if (!keys.length) return;
  past = [...past, { label, keys, before, after }].slice(-LIMIT);
  future = [];
}

function swap(current: AppState, e: Entry, from: AppState, to: AppState): AppState | null {
  if (e.keys.some((k) => current[k] !== from[k])) return null;
  const next = { ...current } as unknown as Record<string, unknown>;
  for (const k of e.keys) { if (to[k] === undefined) delete next[k]; else next[k] = to[k]; }
  return next as unknown as AppState;
}

export function step(current: AppState, direction: "undo" | "redo"): Step {
  const undo = direction === "undo";
  const e = (undo ? past : future).at(-1);
  if (!e) return { ok: false, reason: "empty" };
  const state = swap(current, e, undo ? e.after : e.before, undo ? e.before : e.after);
  if (!state) { clearHistory(); return { ok: false, reason: "stale" }; }
  if (undo) { past = past.slice(0, -1); future = [...future, e]; } else { future = future.slice(0, -1); past = [...past, e]; }
  return { ok: true, state, label: e.label };
}
