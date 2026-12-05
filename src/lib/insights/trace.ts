import type { AuditConfig } from "../audit/types";
import type { AuditFinding } from "../types";

export interface Trace { rule_id: string; check: string; formula_inputs: Record<string, string>; confidence_score: number; threshold_used: string }

const SCORE = { high: 0.9, medium: 0.6, low: 0.3 } as const;

/** The structured "why was this flagged" record. The score is a fixed mapping of the confidence label, not a probability. */
export function traceFor(f: AuditFinding, config: AuditConfig): Trace {
  const t = config.thresholds;
  const check = f.id.split(":").slice(2).join(":") || f.ruleId;
  const threshold = check.startsWith("shrink-") ? "unit-rate rise above 3% with a smaller included amount"
    : f.ruleId === "price_history" ? `info ${t.info}% / review ${t.review}% / high ${t.high}%, sensitivity ×${config.sensitivityScale}`
    : f.ruleId === "arithmetic" || f.ruleId === "tax" ? `rounding tolerance ${config.roundingTolerance}` : "exact match rule";
  return { rule_id: f.ruleId, check, formula_inputs: { expected: f.expected, actual: f.actual, difference: f.difference, amount_at_risk: f.amountAtRisk }, confidence_score: SCORE[f.confidence], threshold_used: threshold };
}
