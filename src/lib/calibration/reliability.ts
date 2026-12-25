/**
 * How well each kind of check has held up against your own decisions. The "log" is the decisions already saved with your data
 * (encrypted with it when the lock is on); nothing new is stored and nothing is sent. Probabilities are whole per-mille.
 * A statistic about checks, never about money.
 */
import { isSimulated } from "../evidence";
import type { AuditFinding, Confidence, FindingDecision, Invoice, RuleId } from "../types";

/** What a stated confidence is taken to mean before there is any history. */
export const STATED: Readonly<Record<Confidence, number>> = { high: 850, medium: 550, low: 250 };
export const MIN_DECIDED_TO_TRUST = 20;
/** The most a check may claim above what you actually confirmed. */
export const MAX_OVERCONFIDENCE = 100;
/** The 95% lower bound on the share you confirmed must reach this. */
export const MIN_LOWER_BOUND = 700;
const PRIOR_WEIGHT = 10;

export interface ClassCalibration {
  rule: RuleId;
  /** Findings you confirmed or saw resolved, or dismissed. Open and held ones are not decisions. */
  decided: number;
  confirmed: number;
  /** Expected calibration error and Brier score, per-mille. Null with no decisions. */
  ece: number | null;
  brier: number | null;
  lowerBound: number;
  reliable: boolean;
}
export type Reliability = Partial<Record<RuleId, ClassCalibration>>;

/** Wilson score 95% lower bound, per-mille. */
export function wilsonLower(k: number, n: number): number {
  if (!n) return 0;
  const z = 1.96, p = k / n, z2 = z * z;
  return Math.max(0, Math.floor((1000 * (p + z2 / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n)))) / (1 + z2 / n)));
}

export function calibrate(findings: readonly AuditFinding[], decisions: Readonly<Record<string, FindingDecision>>): Reliability {
  const by = new Map<RuleId, { p: number; y: 0 | 1; c: Confidence }[]>();
  const seen = new Set<string>();
  for (const f of findings) {
    const d = decisions[f.id];
    if (f.informational || seen.has(f.id) || !d || d === "open" || d === "held") continue;
    seen.add(f.id);
    const row = { p: STATED[f.confidence], y: (d === "dismissed" ? 0 : 1) as 0 | 1, c: f.confidence };
    const list = by.get(f.ruleId);
    if (list) list.push(row); else by.set(f.ruleId, [row]);
  }
  const out: Reliability = {};
  for (const [rule, rows] of by) {
    const n = rows.length, confirmed = rows.reduce((s, r) => s + r.y, 0);
    let ece = 0, over = 0;
    for (const c of ["high", "medium", "low"] as const) {
      const bin = rows.filter((r) => r.c === c);
      if (!bin.length) continue;
      const gap = STATED[c] - (1000 * bin.reduce((s, r) => s + r.y, 0)) / bin.length; // positive: it claimed more than it delivered
      ece += (bin.length / n) * Math.abs(gap);
      over += (bin.length / n) * Math.max(0, gap);
    }
    const lowerBound = wilsonLower(confirmed, n);
    out[rule] = {
      rule, decided: n, confirmed, ece: Math.round(ece),
      brier: Math.round(rows.reduce((s, r) => s + (r.p / 1000 - r.y) ** 2, 0) * (1000 / n)),
      lowerBound, reliable: n >= MIN_DECIDED_TO_TRUST && over <= MAX_OVERCONFIDENCE && lowerBound >= MIN_LOWER_BOUND,
    };
  }
  return out;
}

/** Your own bills only: decisions tried out on the sample or simulated data must not earn a check any trust. */
export function calibrationFor(invoices: readonly Invoice[], audits: Readonly<Record<string, { findings: AuditFinding[] }>>, decisions: Readonly<Record<string, FindingDecision>>): Reliability {
  const own = invoices.filter((i) => i.source !== "demo" && i.extraction !== "mock" && !isSimulated(i));
  return calibrate(own.flatMap((i) => audits[i.id]?.findings ?? []), decisions);
}

/** Whether a finding's kind of check has earned being folded under another card, where one decision covers both. */
export const mayFold = (r: Reliability, f: Pick<AuditFinding, "ruleId">): boolean => r[f.ruleId]?.reliable === true;

/** The chance this finding is real, per-mille: your record for its kind, leaning on the stated confidence while the record is short. */
export function chanceReal(r: Reliability, f: Pick<AuditFinding, "ruleId" | "confidence">): number {
  const c = r[f.ruleId];
  return Math.round(((c?.confirmed ?? 0) * 1000 + PRIOR_WEIGHT * STATED[f.confidence]) / ((c?.decided ?? 0) + PRIOR_WEIGHT));
}
