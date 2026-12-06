import { D, formatMoney } from "./audit/money";
import type { Currency } from "./types";

/**
 * Rapid triage as a pure state machine, so the keyboard flow (A approve, D dispute, S snooze, Z undo) is the same everywhere and testable
 * without a browser. Side effects (saving a case, hiding for a week) belong to the caller; this only tracks the session.
 */
export type TriageChoice = "approve" | "dispute" | "confirm" | "snooze";
export interface TriageItem { id: string; amount: string; currency: Currency }
export interface TriageEntry { item: TriageItem; choice: TriageChoice }
export interface TriageState { items: readonly TriageItem[]; log: readonly TriageEntry[] }
export type TriageEvent = { type: TriageChoice } | { type: "undo" };

export const KEYS: Readonly<Record<string, TriageChoice | "undo">> = { a: "approve", d: "dispute", s: "snooze", z: "undo" };

export const startTriage = (items: readonly TriageItem[]): TriageState => ({ items, log: [] });
export const current = (s: TriageState): TriageItem | undefined => s.items[s.log.length];
export const isDone = (s: TriageState) => s.log.length >= s.items.length;

export function triageReduce(s: TriageState, e: TriageEvent): TriageState {
  if (e.type === "undo") return s.log.length ? { ...s, log: s.log.slice(0, -1) } : s;
  const item = current(s);
  // A dispute with nothing at stake would save an empty case; it is ignored, like the disabled button.
  if (!item || (e.type === "dispute" && !D(item.amount).gt(0))) return s;
  return { ...s, log: [...s.log, { item, choice: e.type }] };
}

export interface TriageSummary {
  /** Bills decided (approved, disputed or marked wrong). Snoozed ones are not cleared. */
  cleared: number; snoozed: number;
  /** Consecutive decided bills at the end of the session; a snooze resets it. */
  streak: number; best: number;
  /** Money put into disputes, per currency, exact to the cent. */
  protectedBy: Record<string, string>;
  /** Everything was decided and nothing was put off. */
  inboxZero: boolean;
}

export function summarize(s: TriageState): TriageSummary {
  let streak = 0, best = 0, cleared = 0, snoozed = 0;
  const by: Record<string, ReturnType<typeof D>> = {};
  for (const { item, choice } of s.log) {
    if (choice === "snooze") { snoozed++; streak = 0; continue; }
    cleared++; streak++; best = Math.max(best, streak);
    if (choice === "dispute") by[item.currency] = (by[item.currency] ?? D(0)).plus(item.amount);
  }
  return { cleared, snoozed, streak, best, protectedBy: Object.fromEntries(Object.entries(by).map(([c, v]) => [c, v.toFixed(2)])), inboxZero: s.items.length > 0 && isDone(s) && snoozed === 0 };
}

/** "3 bills cleared · €41.20 protected". With several currencies each is listed. */
export function streakLine(sum: TriageSummary, fallback: Currency = "EUR"): string {
  const cleared = `${sum.cleared} bill${sum.cleared === 1 ? "" : "s"} cleared`;
  const money = Object.entries(sum.protectedBy).map(([c, v]) => formatMoney(v, c as Currency));
  return `${cleared} · ${money.length ? money.join(" + ") : formatMoney("0.00", fallback)} protected`;
}
