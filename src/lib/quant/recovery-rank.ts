import { D } from "../audit/money";
import type { AuditFinding, Confidence, RuleId } from "../types";

// Uncalibrated starting guesses. Replace with observed dispute outcomes once there are enough of them.
const P_VALID: Record<Confidence, number> = { high: 0.85, medium: 0.55, low: 0.25 };
const P_CONCEDE: Record<RuleId, number> = { arithmetic: 0.9, duplicate_invoice: 0.9, duplicate_line: 0.8, contract_rate: 0.75, tax: 0.7, dates: 0.6, unexpected_fee: 0.45, price_history: 0.3 };
export const MINUTES: Record<RuleId, number> = { arithmetic: 5, duplicate_invoice: 5, duplicate_line: 10, dates: 10, tax: 15, unexpected_fee: 15, contract_rate: 20, price_history: 30 };

export interface Ranked { finding: AuditFinding; expected: string; minutes: number; perMinute: number }

/** Findings ordered by estimated recovery per minute of effort. Amounts in different currencies must be ranked separately by the caller. */
export function rankByRecovery(findings: AuditFinding[]): Ranked[] {
  return findings
    .filter((f) => !f.informational && D(f.amountAtRisk).gt(0))
    .map((finding) => {
      const ev = D(finding.amountAtRisk).times(P_VALID[finding.confidence]).times(P_CONCEDE[finding.ruleId]);
      const minutes = MINUTES[finding.ruleId];
      return { finding, expected: ev.toFixed(2), minutes, perMinute: ev.div(minutes).toNumber() };
    })
    .sort((a, b) => b.perMinute - a.perMinute);
}
