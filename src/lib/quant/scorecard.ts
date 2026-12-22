/**
 * What the built-in tests say about accuracy, in plain numbers. These come from the backtest on generated bills with known errors, so they
 * describe the checks, not any one person's vendors. The wording has to keep saying so.
 */
import baseline from "./backtest/backtest.baseline.json";

type Figures = Record<string, number>;
export interface Scorecard {
  /** Of the bills flagged, the share that really had a planted error. */
  billPrecision: number;
  /** Of the money wrongly billed, the share that sat on a flagged bill. */
  dollarCapture: number;
  /** Clean bills wrongly flagged, per 100 bills, for steady and for volatile vendors. */
  falseAlertsPer100: { steady: number; volatile: number };
  /** Share of planted errors caught, by kind. */
  recall: { label: string; rate: number }[];
  casesTested: number;
}

const LABEL: Record<string, string> = { arithmetic: "Arithmetic mistakes", duplicate_invoice: "Duplicate invoices", price_hike: "Price rises", unexpected_fee: "Unexpected fees", tax_error: "Tax errors" };

export function accuracyScorecard(figures: Figures = baseline.figures as Figures, rules: Record<string, { fired: number }> = baseline.rulePrecision): Scorecard {
  const recall = Object.entries(LABEL).filter(([k]) => typeof figures[`recall.${k}`] === "number").map(([k, label]) => ({ label, rate: figures[`recall.${k}`] }));
  return {
    billPrecision: figures.billPrecision, dollarCapture: figures.dollarCapture,
    falseAlertsPer100: { steady: Math.round((figures["fp.clean"] ?? 0) * 1000) / 10, volatile: Math.round((figures["fp.volatile"] ?? 0) * 1000) / 10 },
    recall, casesTested: Object.values(rules).reduce((n, r) => n + r.fired, 0),
  };
}
