import { D, Decimal, isValidDecimal, str2 } from "../audit/money";
import { caseFigures } from "../recovery";
import type { RecoveryRecord } from "../types";
import type { Goal } from "./engine";
import type { Cancellation } from "./cancel";
import { savings, type Negotiation } from "./negotiate";

/** Money you kept: a cancelled plan, a bill negotiated lower, a refund won. It can be swept into a goal jar once. */
export interface SweepEvent { id: string; kind: "cancelled" | "negotiated" | "refund"; label: string; amount: string; currency: string; at: string }

export function sweepEvents(a: { cancellations: Cancellation[]; negotiations: Negotiation[]; recovery: RecoveryRecord[] }): SweepEvent[] {
  const out: SweepEvent[] = [];
  for (const c of a.cancellations) if (D(c.amount).gt(0)) out.push({ id: `cancel:${c.subKey}`, kind: "cancelled", label: `Cancelled ${c.name}`, amount: str2(D(c.amount)), currency: c.currency, at: c.cancelledOn });
  for (const n of a.negotiations) { const s = savings(n.oldMonthly, n.newMonthly); if (s.won) out.push({ id: `neg:${n.id}`, kind: "negotiated", label: `${n.vendor} lowered`, amount: s.monthly, currency: n.currency, at: n.at }); }
  // Refunds only count once received or applied, and never for the scripted demo cases.
  for (const r of a.recovery) { if (r.source === "demo") continue; const got = caseFigures(r).resolved; if (got.gt(0)) out.push({ id: `refund:${r.id}`, kind: "refund", label: `Refund from ${r.vendorName}`, amount: str2(got), currency: r.currency, at: r.updatedAt }); }
  return out;
}

/** What is still left to sweep from an event. `swept` holds the running total already moved per event, so a refund that grows later can be swept again for the difference only. */
export const sweepLeft = (e: SweepEvent, swept: Record<string, string>): string => str2(Decimal.max(D(e.amount).minus(isValidDecimal(swept[e.id] ?? "0") ? D(swept[e.id] ?? "0") : D(0)), 0));
export const sweepable = (events: SweepEvent[], swept: Record<string, string>) => events.filter((e) => D(sweepLeft(e, swept)).gt(0));

/** Moves what is left of one event into one goal. Returns null when there is nothing left, the goal is missing, or the currencies differ. Pure and idempotent: a second call finds nothing left. */
export function applySweep(goals: Goal[], swept: Record<string, string>, e: SweepEvent, goalId: string): { goals: Goal[]; swept: Record<string, string>; moved: string } | null {
  const goal = goals.find((g) => g.id === goalId);
  const left = D(sweepLeft(e, swept));
  if (!goal || goal.currency !== e.currency || left.lte(0)) return null;
  return {
    goals: goals.map((g) => (g.id === goalId ? { ...g, saved: str2(D(g.saved).plus(left)) } : g)),
    swept: { ...swept, [e.id]: str2(D(swept[e.id] ?? "0").plus(left)) },
    moved: str2(left),
  };
}
