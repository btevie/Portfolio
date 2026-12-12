import { rankFindings, type BulkKind, type QueueItem } from "./findings-queue";
import type { Audits } from "./data/selectors";
import type { AppState } from "./types";

/** What rapid review steps through: open, undecided findings only. Clean bills, held, approved and dismissed findings stay out. */
export function flaggedQueue(state: AppState, audits: Audits): QueueItem[] {
  return rankFindings(state, audits, "decide", true).flatMap((l) => l.items);
}

export type ReviewKey = { type: "step"; by: 1 | -1 } | { type: "decide"; kind: Exclude<BulkKind, "export"> };
const KEYS: Readonly<Record<string, ReviewKey>> = {
  j: { type: "step", by: 1 }, ArrowRight: { type: "step", by: 1 },
  k: { type: "step", by: -1 }, ArrowLeft: { type: "step", by: -1 },
  c: { type: "decide", kind: "confirm" }, h: { type: "decide", kind: "hold" }, d: { type: "decide", kind: "dismiss" },
};

export function reviewKey(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean; repeat?: boolean; isComposing?: boolean }, typing: boolean): ReviewKey | null {
  if (typing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return null;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const act = Object.hasOwn(KEYS, k) ? KEYS[k] : null;
  return act && e.repeat && act.type === "decide" ? null : act; // holding a key may scroll the list, never decide twice
}
