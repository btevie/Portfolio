import { dedupedAmountAtRisk, findingNamesLine } from "./audit/engine";
import { D } from "./audit/money";
import { citationsFor, type Citation, type CiteContext } from "./citations";
import type { AuditFinding, Invoice, RuleId } from "./types";

/** One clear takeaway per bill: the finding to act on first, what to do, and how many other checks point the same way. */
export interface PrimarySignal {
  finding: AuditFinding;
  headline: string;
  action: string;
  stance: "hold" | "check";
  /** The money at stake across all open findings, counted once (overlapping findings are not added). */
  amount: string;
  /** Other open findings, strongest first. Their full maths stays on each finding card and in forensic mode. */
  supporting: AuditFinding[];
  /** Supporting findings about the same line or rule as the primary one: they confirm it rather than add to it. */
  corroborating: number;
  citations: Citation[];
}

const SEV = { high: 0, medium: 1, low: 2 } as const;
/** Exact rules prove a mistake in the bill itself; statistical ones only say it is unusual. Exact comes first on a tie of money. */
const EXACT = new Set<RuleId>(["arithmetic", "tax", "duplicate_invoice", "duplicate_line", "dates", "contract_rate"]);

export function rankFindings(findings: AuditFinding[]): AuditFinding[] {
  return findings.filter((f) => !f.informational).sort((a, b) =>
    (a.classification === b.classification ? 0 : a.classification === "LIKELY_ERROR" ? -1 : 1)
    || Number(EXACT.has(b.ruleId)) - Number(EXACT.has(a.ruleId))
    || D(b.amountAtRisk).comparedTo(D(a.amountAtRisk))
    || SEV[a.severity] - SEV[b.severity] || a.id.localeCompare(b.id));
}

/** `open` are the findings still needing a decision. Null when there is nothing to act on. */
export function primarySignal(inv: Invoice, open: AuditFinding[], ctx: CiteContext = {}): PrimarySignal | null {
  const ranked = rankFindings(open);
  const [finding, ...supporting] = ranked;
  if (!finding) return null;
  const lineIds = new Set(inv.lineItems.filter((l) => findingNamesLine(finding.id, l.id)).map((l) => l.id));
  const corroborating = supporting.filter((s) => s.ruleId === finding.ruleId || inv.lineItems.some((l) => lineIds.has(l.id) && findingNamesLine(s.id, l.id))).length;
  return {
    finding, supporting, corroborating,
    headline: finding.title,
    action: finding.recommendedAction,
    stance: finding.classification === "LIKELY_ERROR" ? "hold" : "check",
    amount: dedupedAmountAtRisk(ranked, [inv]),
    citations: citationsFor(finding, inv, ctx),
  };
}
