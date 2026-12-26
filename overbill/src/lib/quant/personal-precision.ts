/**
 * How often a kind of finding is right, for this person. Starts from what the backtest measured, then moves toward what they
 * decided themselves: "Yes, this is wrong" and "Resolved with vendor" count as right, "This is fine" as wrong. A Beta posterior, so a
 * handful of decisions nudges the figure and many decisions take it over. Pure and deterministic.
 */
import type { AuditFinding, FindingDecision, RuleId } from "../types";
import baseline from "./backtest/backtest.baseline.json";
import { wilson } from "./stats-core";

/** How many bills' worth of belief the backtest counts for. Low on purpose: it was measured on generated bills, not this person's vendors. */
export const PRIOR_STRENGTH = 6;
const FALLBACK = 0.5;
type Rate = { fired: number; right: number; rate: number };

export interface RulePrecision { rule: RuleId; p: number; lo: number; hi: number; prior: number; right: number; wrong: number; decided: number; /** Real outcomes behind `p`: backtest bills where the rule fired, plus the person's decisions. */ n: number }

const priorFor = (rule: RuleId): { p: number; n: number } => {
  const r = (baseline.rulePrecision as Record<string, Rate>)[rule];
  // The lower end of the backtest interval: a perfect score on generated bills is still not certainty about real ones.
  return r && r.fired >= 20 ? { p: wilson(r.right, r.fired).lo, n: r.fired } : { p: FALLBACK, n: 0 };
};

export function personalPrecision(rule: RuleId, findings: AuditFinding[], decisions: Record<string, FindingDecision>): RulePrecision {
  let right = 0, wrong = 0;
  for (const f of findings) {
    if (f.ruleId !== rule || f.informational) continue;
    const d = decisions[f.id];
    if (d === "confirmed" || d === "resolved") right++; else if (d === "dismissed") wrong++;
  }
  const { p: prior, n: seen } = priorFor(rule);
  const a = prior * PRIOR_STRENGTH + right, b = (1 - prior) * PRIOR_STRENGTH + wrong, n = a + b;
  const p = Math.min(0.98, a / n), sd = Math.sqrt((a * b) / (n * n * (n + 1)));
  return { rule, p, lo: Math.max(0, p - 1.96 * sd), hi: Math.min(0.99, p + 1.96 * sd), prior, right, wrong, decided: right + wrong, n: seen + right + wrong };
}

export function precisionTable(findings: AuditFinding[], decisions: Record<string, FindingDecision>): (rule: RuleId) => number {
  const cache = new Map<RuleId, number>();
  return (rule) => { let v = cache.get(rule); if (v === undefined) { v = personalPrecision(rule, findings, decisions).p; cache.set(rule, v); } return v; };
}
