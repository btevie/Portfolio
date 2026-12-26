import { D, formatMoney } from "../audit/money";
import { makeFinding } from "../audit/rules/util";
import { fromMinor, toMinor } from "../engine/minor";
import type { AuditFinding, Confidence, Invoice, RuleId, Severity } from "../types";
import type { NichePackId } from "./types";

export const minor = (v: string | undefined, cur: string): bigint => toMinor(v ?? "0", cur);
export const money = (m: bigint, cur: string): string => fromMinor(m, cur);
export const show = (m: bigint, cur: string): string => formatMoney(fromMinor(m, cur), cur);
export const positive = (m: bigint): bigint => (m > BigInt(0) ? m : BigInt(0));

export interface NicheFinding {
  pack: NichePackId;
  ruleId: RuleId;
  /** Short code, unique per check; with `lineId` it makes the finding id. */
  code: string;
  lineId?: string;
  title: string;
  explanation: string;
  expected: string;
  actual: string;
  /** Money in minor units that is in question; 0 for a question without money. */
  risk: bigint;
  evidence: string[];
  confidence: Confidence;
  confidenceReason: string;
  uncertainty: string;
  action: string;
  /** The bill's own arithmetic or a recalculation from your terms: a likely error rather than a question. */
  likely?: boolean;
  severity?: Severity;
}

/** One finding in the shared shape. The `dom-niche-` key means the engine counts its money once when a core rule already covers the same line. */
export function nicheFinding(inv: Invoice, f: NicheFinding): AuditFinding {
  const severity: Severity = f.severity ?? (f.confidence === "high" ? "high" : "medium");
  return makeFinding(inv, {
    ruleId: f.ruleId, key: `dom-niche-${f.pack}-${f.code}${f.lineId ? `-line-${f.lineId}` : ""}`,
    classification: f.likely ? "LIKELY_ERROR" : "REVIEW_NEEDED", severity, title: f.title, explanation: f.explanation, expected: f.expected, actual: f.actual,
    difference: show(f.risk, inv.currency), evidence: f.evidence, confidence: f.confidence, confidenceReason: f.confidenceReason, uncertainty: f.uncertainty,
    recommendedAction: f.action, amountAtRisk: money(f.risk, inv.currency),
  });
}

/** Bill-text search that never throws on odd input and caps what it reads. */
export const textOf = (inv: Invoice): string => inv.lineItems.map((l) => l.description).join("\n").slice(0, 60_000);
export const lineMinor = (l: { total: string }, cur: string) => minor(l.total, cur);
export const decOr = (v: string | undefined) => D(v ?? "0");
