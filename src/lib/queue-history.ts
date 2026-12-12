import type { FindingDecision } from "./types";

/**
 * Undo for keyboard triage in the findings queue, as a pure stack. Each decision made from the keyboard is recorded with the decision every
 * finding had before it, so Z puts back exactly those findings and nothing else, even when other changes happened in between elsewhere.
 * A finding decided again after the recorded batch is left as the person last set it.
 */
export interface DecisionBatch { label: string; /** Finding id → what it was before. */ before: Readonly<Record<string, FindingDecision>>; /** What this batch set. */ after: FindingDecision }
export interface QueueHistory { done: readonly DecisionBatch[] }
export const MAX_BATCHES = 50;
export const emptyHistory: QueueHistory = { done: [] };

export function recordBatch(h: QueueHistory, label: string, ids: readonly string[], decisions: Readonly<Record<string, FindingDecision>>, after: FindingDecision): QueueHistory {
  const before = Object.fromEntries(ids.map((id) => [id, decisions[id] ?? "open"] as const));
  return { done: [...h.done, { label, before, after }].slice(-MAX_BATCHES) };
}

export interface UndoPlan { label: string; /** Findings to put back, with the decision to put back. */ entries: [string, FindingDecision][]; /** Findings left alone because they were decided again since. */ skipped: string[] }

/** What undoing the last batch would do, given the decisions as they stand now. Null when there is nothing to undo. */
export function planUndo(h: QueueHistory, decisions: Readonly<Record<string, FindingDecision>>): { plan: UndoPlan; rest: QueueHistory } | null {
  const last = h.done[h.done.length - 1];
  if (!last) return null;
  const entries: UndoPlan["entries"] = [], skipped: string[] = [];
  for (const [id, was] of Object.entries(last.before)) { if ((decisions[id] ?? "open") === last.after) entries.push([id, was]); else skipped.push(id); }
  return { plan: { label: last.label, entries, skipped }, rest: { done: h.done.slice(0, -1) } };
}

/** Keyboard cursor: the id to focus after the row at `index` leaves the list (or stays), clamped to what is left. */
export function nextFocus(ids: readonly string[], index: number): string | null {
  if (!ids.length) return null;
  return ids[Math.min(Math.max(index, 0), ids.length - 1)];
}

/** One screen's undo memory behind methods, so handlers always see the latest decisions without the screen re-rendering. */
export function createUndoMemory() {
  let hist: QueueHistory = emptyHistory, decisions: Readonly<Record<string, FindingDecision>> = {};
  return {
    sync(d: Readonly<Record<string, FindingDecision>>) { decisions = d; },
    record(label: string, ids: readonly string[], after: FindingDecision) { hist = recordBatch(hist, label, ids, decisions, after); },
    undo(): UndoPlan | null { const u = planUndo(hist, decisions); if (!u) return null; hist = u.rest; return u.plan; },
  };
}
