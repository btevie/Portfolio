/**
 * Findings ordered by what they are worth to chase: amount × how often this kind of finding is right × how often vendors concede it ×
 * how much the evidence behind it supports it, per minute of effort. "How often it is right" is measured by the backtest (the lower end
 * of its 95 % interval, so a check that has only been seen a few times is not trusted more than the data allows), not guessed.
 */
import { D } from "../audit/money";
import type { AuditFinding, RuleId } from "../types";
import baseline from "./backtest/backtest.baseline.json";
import type { Evidence, Verdict } from "./evidence";
import { wilson } from "./stats-core";

const CONCEDE: Record<RuleId, number> = { arithmetic: 0.9, duplicate_invoice: 0.9, duplicate_line: 0.8, contract_rate: 0.75, tax: 0.7, dates: 0.6, unexpected_fee: 0.45, price_history: 0.3 };
const MINUTES: Record<RuleId, number> = { arithmetic: 5, duplicate_invoice: 5, duplicate_line: 10, dates: 10, tax: 15, unexpected_fee: 15, contract_rate: 20, price_history: 30 };
const EVIDENCE_WEIGHT: Record<Verdict, number> = { proven: 1, supported: 1, weak: 0.5, insufficient_data: 0.4, hint: 0.2 };
const FALLBACK_PRECISION = 0.5;

/** What an hour of the person's time is taken to be worth, in currencies where a unit is roughly a euro. Others are not charged. */
export const HOUR_VALUE = 20;
const UNIT_LIKE = new Set(["EUR", "USD", "GBP", "CHF"]);
export const timeCost = (minutes: number, currency: string): number => (UNIT_LIKE.has(currency) ? (minutes / 60) * HOUR_VALUE : 0);

/** The starting guess, pulled toward the share of money the person's own disputes of this kind brought back. Four cases weigh as much as the guess. */
export const concedeRate = (rule: RuleId, own?: { cases: number; yield: number | null }): number =>
  own && own.cases >= 2 && own.yield !== null ? (CONCEDE[rule] * 4 + Math.min(1, own.yield) * own.cases) / (4 + own.cases) : CONCEDE[rule];

type Rate = { fired: number; right: number };
/** How often findings of this rule were on a bill that really had an error: the lower end of the interval measured by the backtest. */
export function measuredPrecision(rule: RuleId, table: Record<string, Rate> = baseline.rulePrecision as Record<string, Rate>): number {
  const r = table[rule];
  return r && r.fired >= 20 ? wilson(r.right, r.fired).lo : FALLBACK_PRECISION;
}

export interface Ranked { finding: AuditFinding; expected: string; net: string; minutes: number; perMinute: number; precision: number }

/** Amounts in different currencies must be ranked separately by the caller. */
/** `precisionOf` lets the caller supply its own hit rate per check (for example one learned from the person's own decisions). */
export function rankByExpectedValue(findings: AuditFinding[], evidence?: Map<string, Evidence>, table?: Record<string, Rate>, precisionOf?: (rule: RuleId) => number, opts: { currency?: string; own?: (rule: RuleId) => { cases: number; yield: number | null } | undefined } = {}): Ranked[] {
  return findings
    .filter((f) => !f.informational && D(f.amountAtRisk).gt(0))
    .map((finding) => {
      const precision = precisionOf ? precisionOf(finding.ruleId) : measuredPrecision(finding.ruleId, table);
      const weight = EVIDENCE_WEIGHT[evidence?.get(finding.id)?.verdict ?? "supported"];
      const ev = D(finding.amountAtRisk).times(precision).times(concedeRate(finding.ruleId, opts.own?.(finding.ruleId))).times(weight);
      const minutes = MINUTES[finding.ruleId];
      return { finding, expected: ev.toFixed(2), net: ev.minus(timeCost(minutes, opts.currency ?? "EUR")).toFixed(2), minutes, perMinute: ev.div(minutes).toNumber(), precision };
    })
    .sort((a, b) => Number(b.net) - Number(a.net) || b.perMinute - a.perMinute);
}
