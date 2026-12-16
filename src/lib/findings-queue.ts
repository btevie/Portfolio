import { D, Decimal } from "./audit/money";
import { safeCsvRow } from "./csv-safe";
import { isSimulated } from "./evidence";
import { isOpen, type Audits } from "./data/selectors";
import { proofFor } from "./proof";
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
}
export interface QueueLane { currency: Currency; items: QueueItem[]; /** Sum of amounts at stake of the items in this lane, in this lane's currency. */ atStake: string }
export type QueueView = "decide" | "held" | "all";

/** Higher first. Equal scores fall back to amount, then confidence, then id, so the order never depends on input order. */
export function compareItems(a: QueueItem, b: QueueItem): number {
  return D(b.score).comparedTo(D(a.score)) || D(b.finding.amountAtRisk).comparedTo(D(a.finding.amountAtRisk)) || CONF_ORDER[a.finding.confidence] - CONF_ORDER[b.finding.confidence] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** With `tuckApproved`, the Decide-now list leaves out findings the person already approved: they are decided, so they wait behind a toggle. */
export function rankFindings(state: AppState, audits: Audits, view: QueueView = "decide", tuckApproved = false): QueueLane[] {
  const lanes = new Map<Currency, QueueItem[]>();
  const withCase = new Set(state.recovery.filter((r) => r.findingId && r.status !== "dismissed").map((r) => r.findingId as string));
  for (const inv of state.invoices) {
    if (inv.isCredit || isSimulated(inv)) continue;
    for (const f of audits[inv.id]?.findings ?? []) {
      if (f.informational) continue;
      const decision = state.decisions[f.id] ?? "open";
      const open = isOpen(state, f, audits);
      if (view === "decide" ? !open || decision === "held" || (tuckApproved && decision === "confirmed") : view === "held" ? decision !== "held" || !open : false) continue;
      const item: QueueItem = { id: f.id, invoiceId: inv.id, vendorName: inv.vendorName, number: inv.number, currency: inv.currency, finding: f, decision, score: D(f.amountAtRisk).times(CONFIDENCE_WEIGHT[f.confidence]).toFixed(4), hasCase: withCase.has(f.id) };
      const lane = lanes.get(inv.currency);
      if (lane) lane.push(item); else lanes.set(inv.currency, [item]);
    }
  }
  return [...lanes].map(([currency, items]) => ({
    currency, items: items.sort(compareItems), atStake: items.reduce((s: Decimal, i) => s.plus(i.finding.amountAtRisk), D(0)).toFixed(2),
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
export type QueueKey = { type: "select" } | { type: "bulk"; kind: BulkKind } | { type: "clear" } | { type: "all" };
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
    case "Escape": return { type: "clear" };
    default: return null;
  }
}
