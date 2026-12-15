import { ruleCoverage } from "./coverage";
import type { AuditResult } from "./audit/types";
import type { AppState, Invoice, RuleId } from "./types";

export interface PassBadge { id: RuleId; label: string; /** What was actually compared, for the hover text and screen readers. */ title: string }

const BADGE: Record<RuleId, { label: string; title: string }> = {
  arithmetic: { label: "Math adds up", title: "Quantity × price, line sums and the total were recomputed and agree." },
  tax: { label: "Tax", title: "The tax amount was recomputed from the stated rate and agrees." },
  duplicate_invoice: { label: "Not a duplicate", title: "No other bill from this vendor has the same number, total and date." },
  duplicate_line: { label: "No repeated lines", title: "No line is repeated with the same description, quantity and price." },
  dates: { label: "Dates", title: "Invoice and due dates are in a sensible order." },
  price_history: { label: "In line with history", title: "Prices are within the usual range of this vendor's earlier bills." },
  contract_rate: { label: "Agreed rate", title: "Line prices match the rates or expected amount you entered." },
  unexpected_fee: { label: "No new fees", title: "Every fee line also appeared on earlier bills." },
};

/**
 * What a clean bill actually passed: only checks that had something to compare and found nothing. A check that ran with too little to go on
 * is counted as `limited`, never shown as passed, so a badge is never more reassuring than the evidence.
 */
export function passBadges(inv: Invoice, audit: AuditResult, state: AppState): { passed: PassBadge[]; limited: number } {
  const hit = new Set(audit.findings.filter((f) => !f.informational).map((f) => f.ruleId));
  const cover = ruleCoverage(inv, audit, state);
  return {
    passed: cover.filter((c) => c.status === "ran" && !hit.has(c.id)).map((c) => ({ id: c.id, ...BADGE[c.id] })),
    limited: cover.filter((c) => c.status === "limited").length,
  };
}
