import { D, Decimal } from "./audit/money";
import { safeCsvRow } from "./csv-safe";
import { isSimulated } from "./evidence";
import { isOpen, type Audits } from "./data/selectors";
import { corroborate } from "./forensic/corroborate";
import { findingWeight } from "./forensic/weight";
import { proofFor } from "./proof";
import { priorityMinor, type EffortWeights } from "./dispute-priority";
import type { DisputeInterval } from "./engine/shadow-ledger";
import { fromMinor, toMinor } from "./engine/minor";
import { mayFold, type Reliability } from "./calibration/reliability";
import { voiOf } from "./calibration/voi";
import { dedupedAmountAtRisk } from "./audit/engine";
import type { AppState, AuditFinding, Confidence, Currency, FindingDecision, Invoice } from "./types";

/**
 * One ranked list of every finding across every bill. Findings in different currencies are never compared or summed, so each
 * currency is its own lane; inside a lane the order is exact: amount at stake × how sure the rule is, largest first.
 */
export const CONFIDENCE_WEIGHT: Readonly<Record<Confidence, string>> = { high: "1", medium: "0.6", low: "0.3" };
const CONF_ORDER: Record<Confidence, number> = { high: 0, medium: 1, low: 2 };

export interface QueueItem {
  id: string; invoiceId: string; vendorName: string; number: string; currency: Currency;
  finding: AuditFinding; decision: FindingDecision;
  /** Amount at stake × confidence weight, an exact decimal string. Only compared inside one currency. */
  score: string;
  /** A dispute is already running on this finding. */
  hasCase: boolean;
  /** Other findings folded into this card because they flag the same charge. A decision on the card applies to them too. */
  alsoIds: string[];
  /** Independent lines of evidence behind the card (1 = a single check). */
  independent: number;
  /** Why the card ranks where it does, when weighting is on. */
  weightNote?: string;
  /** Value of looking at a "needs review" card, in minor units (a whole number as text). Set when calibration is passed in. */
  voi?: string;
}
export interface QueueLane { currency: Currency; items: QueueItem[]; /** Sum of amounts at stake of the items in this lane, in this lane's currency. */ atStake: string }
export type QueueView = "decide" | "held" | "all";

/** Higher first. Equal scores fall back to amount, then confidence, then id, so the order never depends on input order. */
export function compareItems(a: QueueItem, b: QueueItem): number {
  // Likely errors stay on top; among cards that need review, the one most worth looking at comes first.
  if (a.voi !== undefined && b.voi !== undefined) {
    const x = BigInt(a.voi), y = BigInt(b.voi);
    if (x !== y) return x > y ? -1 : 1;
  } else if ((a.voi === undefined) !== (b.voi === undefined)) return a.voi === undefined ? -1 : 1;
  return D(b.score).comparedTo(D(a.score)) || D(b.finding.amountAtRisk).comparedTo(D(a.finding.amountAtRisk)) || CONF_ORDER[a.finding.confidence] - CONF_ORDER[b.finding.confidence] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** With `tuckApproved`, the Decide-now list leaves out findings the person already approved: they are decided, so they wait behind a toggle. */
export interface RankOptions {
  /** Fold findings that flag the same charge into one card. */
  fold?: boolean;
  /** ISO date. When given, a finding's score is weighted by how recent the bill is and how large the finding is next to it. */
  today?: string;
  /** Your record per kind of check. When given, a finding is only folded into a card if both kinds have earned it, and review cards are ranked by the value of looking. */
  reliability?: Reliability;
  /** The person asked to rank by certain money less their effort instead. It reorders a lane and changes nothing else. */
  priority?: { weights: EffortWeights; intervalOf: (invoiceId: string) => DisputeInterval | null };
}

export function rankFindings(state: AppState, audits: Audits, view: QueueView = "decide", tuckApproved = false, opts: RankOptions = {}): QueueLane[] {
  const lanes = new Map<Currency, QueueItem[]>();
  const withCase = new Set(state.recovery.filter((r) => r.findingId && r.status !== "dismissed").map((r) => r.findingId as string));
  for (const inv of state.invoices) {
    if (inv.isCredit || isSimulated(inv)) continue;
    const all = audits[inv.id]?.findings ?? [];
    const rel = opts.reliability;
    let grouped = opts.fold ? corroborate(inv, all) : null;
    // One decision on a card decides everything under it, so an unproven check keeps its own card and needs its own decision.
    if (grouped && rel) grouped = grouped.flatMap((c) => {
      const under = c.signals.slice(1).filter((s) => mayFold(rel, c.lead) && mayFold(rel, s));
      if (under.length === c.signals.length - 1) return [c];
      return [c.lead, ...c.signals.slice(1).filter((s) => !under.includes(s))].flatMap((s) => corroborate(inv, s === c.lead ? [s, ...under] : [s]));
    });
    const cards = grouped ? new Map(grouped.map((c) => [c.id, c])) : null;
    const openHere = rel ? all.filter((x) => !x.informational && isOpen(state, x, audits)) : [];
    const folded = cards ? new Set([...cards.values()].flatMap((c) => c.alsoIds)) : null;
    // What the bill's open cards claim together: the certain floor is shared over this.
    const billMinor = opts.priority ? all.reduce((s, x) => (x.informational || folded?.has(x.id) || !isOpen(state, x, audits) ? s : s + toMinor(cards?.get(x.id)?.amountAtRisk ?? x.amountAtRisk, inv.currency)), BigInt(0)) : undefined;
    for (const f of all) {
      if (f.informational || folded?.has(f.id)) continue;
      const decision = state.decisions[f.id] ?? "open";
      const open = isOpen(state, f, audits);
      if (view === "decide" ? !open || decision === "held" || (tuckApproved && decision === "confirmed") : view === "held" ? decision !== "held" || !open : false) continue;
      const card = cards?.get(f.id);
      const w = opts.today ? findingWeight(f, inv, opts.today) : null;
      const base = D(card?.amountAtRisk ?? f.amountAtRisk).times(CONFIDENCE_WEIGHT[card?.confidence ?? f.confidence]);
      const item: QueueItem = {
        id: f.id, invoiceId: inv.id, vendorName: inv.vendorName, number: inv.number, currency: inv.currency, finding: f, decision,
        score: opts.priority ? fromMinor(priorityMinor({ ruleId: f.ruleId, amountAtRisk: card?.amountAtRisk ?? f.amountAtRisk, confidence: card?.confidence ?? f.confidence }, inv.currency, opts.priority.intervalOf(inv.id), opts.priority.weights, billMinor), inv.currency) : (w ? base.times(w.permille).div(1000) : base).toFixed(4), hasCase: withCase.has(f.id) || !!card?.alsoIds.some((id) => withCase.has(id)),
        alsoIds: card?.alsoIds ?? [], independent: card?.independent ?? 1, ...(w ? { weightNote: w.why } : {}),
        ...(rel && !opts.priority && f.classification === "REVIEW_NEEDED" ? { voi: String(voiOf(inv, openHere, card?.signals ?? [f], rel).score) } : {}),
      };
      const lane = lanes.get(inv.currency);
      if (lane) lane.push(item); else lanes.set(inv.currency, [item]);
    }
  }
  const stake = (items: QueueItem[]) => (opts.reliability
    ? dedupedAmountAtRisk(items.map((i) => i.finding), state.invoices)
    : items.reduce((s: Decimal, i) => s.plus(i.finding.amountAtRisk), D(0)).toFixed(2));
  return [...lanes].map(([currency, items]) => ({
    currency, items: items.sort(compareItems), atStake: stake(items),
  })).sort((a, b) => b.items.length - a.items.length || (a.currency < b.currency ? -1 : 1));
}

/** The one thing to do next with a finding. Undecided: approve it in place. Approved: start the dispute. Already disputing: open it. */
export type NextStep = { kind: "approve"; label: string } | { kind: "link"; label: string };
export function nextStep(it: Pick<QueueItem, "decision" | "hasCase">): NextStep {
  if (it.hasCase) return { kind: "link", label: "Open dispute" };
  if (it.decision === "confirmed") return { kind: "link", label: "Start dispute" };
  if (it.decision === "held") return { kind: "link", label: "Review" };
  return { kind: "approve", label: "Approve" };
}

export type BulkKind = "confirm" | "hold" | "dismiss" | "export";
export interface BulkPlan {
  kind: BulkKind;
  /** Findings that will change (or be exported). */
  ids: string[];
  /** Selected findings left alone, with the reason, so a bulk action is never a surprise. */
  skipped: { id: string; why: string }[];
}

/** What a bulk action would touch. Dismissing never silently drops a finding that has a running dispute. */
export function planBulk(items: readonly QueueItem[], selected: ReadonlySet<string>, kind: BulkKind): BulkPlan {
  const ids: string[] = [], skipped: BulkPlan["skipped"] = [];
  for (const it of items) {
    if (!selected.has(it.id)) continue;
    if (kind === "export") ids.push(it.id);
    // A card stands for every check folded under it, so deciding the card decides them all.
    else if (kind !== "dismiss" && it.alsoIds.length && !(kind === "confirm" ? it.decision === "confirmed" : it.decision === "held")) ids.push(it.id, ...it.alsoIds);
    else if (kind === "dismiss" && it.alsoIds.length && !it.hasCase && it.decision !== "dismissed") ids.push(it.id, ...it.alsoIds);
    else if (kind === "dismiss" && it.hasCase) skipped.push({ id: it.id, why: "A dispute is running on it" });
    else if ((kind === "confirm" && it.decision === "confirmed") || (kind === "hold" && it.decision === "held") || (kind === "dismiss" && it.decision === "dismissed")) skipped.push({ id: it.id, why: "Already " + (kind === "confirm" ? "confirmed" : kind === "hold" ? "on hold" : "dismissed") });
    else ids.push(it.id);
  }
  return { kind, ids, skipped };
}

export const DECISION_FOR: Record<Exclude<BulkKind, "export">, "confirmed" | "held" | "dismissed"> = { confirm: "confirmed", hold: "held", dismiss: "dismissed" };

/** The chosen findings as CSV, one row each, with the working shown so the file stands on its own. No currency is ever totalled. */
export function queueCsv(items: readonly QueueItem[], ids: ReadonlySet<string>, invoices: readonly Invoice[]): string {
  const byId = new Map(invoices.map((i) => [i.id, i]));
  const rows = [safeCsvRow(["Vendor", "Bill number", "Currency", "Finding", "Rule", "Classification", "Confidence", "Amount at stake", "Bill says", "Should be", "Working", "Your decision"])];
  for (const it of items) {
    if (!ids.has(it.id)) continue;
    const inv = byId.get(it.invoiceId), f = it.finding;
    rows.push(safeCsvRow([it.vendorName, it.number, it.currency, f.title, f.ruleId, f.classification, f.confidence, f.amountAtRisk, f.actual, f.expected, inv ? proofFor(f, inv).formula : "", it.decision]));
  }
  return rows.join("\r\n");
}

/** Single-key actions on the ranked list. Pure so the "never fire while typing" rule can be tested without a browser. */
export type QueueKey = { type: "select" } | { type: "bulk"; kind: BulkKind } | { type: "clear" } | { type: "all" } | { type: "undo" };
export interface KeyInput { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean; repeat?: boolean; isComposing?: boolean; defaultPrevented?: boolean }
export interface KeyContext { typing: boolean; dialogOpen: boolean }

export function queueKey(e: KeyInput, ctx: KeyContext): QueueKey | null {
  if (ctx.typing || ctx.dialogOpen || e.repeat || e.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return null;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (e.shiftKey && k === "a") return { type: "all" };
  if (e.shiftKey) return null;
  switch (k) {
    case "x": return { type: "select" };
    case "c": return { type: "bulk", kind: "confirm" };
    case "h": return { type: "bulk", kind: "hold" };
    case "d": return { type: "bulk", kind: "dismiss" };
    case "e": return { type: "bulk", kind: "export" };
    case "z": return { type: "undo" };
    case "Escape": return { type: "clear" };
    default: return null;
  }
}
