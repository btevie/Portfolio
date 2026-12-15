import { D, formatMoney } from "./audit/money";
import { findingBasis } from "./evidence";
import type { AuditFinding, Currency } from "./types";

/**
 * Every flagged finding says four things in plain words: what is wrong, by exactly how much, what it was compared with
 * (and which check did the comparing), and how sure the check is. Deterministic: the same finding always reads the same.
 * `gaps` names any part the check itself left blank and this had to fill in, so a test can fail the check that was lazy.
 */
export interface FindingExplanation {
  /** What is wrong, in one or two plain sentences. */
  plain: string;
  /** The exact difference: the amount, or a clear "no amount" statement. */
  delta: string;
  /** What it was compared with, e.g. "Expected: 1 × 100.00". */
  baseline: string;
  /** Which check ran and how firm its kind of evidence is, e.g. "Price rise check · pattern or estimate". */
  rule: string;
  confidence: { level: "High" | "Medium" | "Low"; reason: string };
  gaps: string[];
}

const blank = (s: string | undefined) => !s || !s.trim() || /^[-–—.\s]+$/.test(s);
const sentence = (s: string) => { const t = s.trim(); return /[.!?]$/.test(t) ? t : `${t}.`; };
const LEVEL = { high: "High", medium: "Medium", low: "Low" } as const;

export function explainFinding(f: AuditFinding, ruleName: (id: string) => string, currency: Currency = "EUR"): FindingExplanation {
  const gaps: string[] = [];
  const basis = findingBasis(f);
  const money = (v: string) => formatMoney(v, currency);

  let plain = f.explanation;
  if (blank(plain)) { gaps.push("explanation"); plain = `${sentence(f.title)}${!blank(f.expected) && !blank(f.actual) ? ` Expected ${f.expected}; the bill shows ${f.actual}.` : ""}`; }

  let delta = f.difference;
  if (blank(delta)) {
    gaps.push("difference");
    delta = D(f.amountAtRisk).gt(0) ? `Up to ${money(f.amountAtRisk)} at stake` : "No amount: this is a note about the document, not a charge";
  }

  let baseline = blank(f.expected) ? "" : `Expected: ${f.expected}`;
  if (!baseline) { gaps.push("expected"); baseline = `Checked against: ${basis.detail}`; }

  const rule = `${ruleName(f.ruleId)} · ${basis.label.toLowerCase()}`;

  const level = LEVEL[f.confidence as keyof typeof LEVEL];
  if (!level) gaps.push("confidence");
  let reason = f.confidenceReason;
  if (blank(reason)) { gaps.push("confidenceReason"); reason = basis.detail; }

  return { plain, delta, baseline, rule, confidence: { level: level ?? "Low", reason: sentence(reason) }, gaps };
}
