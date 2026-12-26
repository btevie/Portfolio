/**
 * The audit scored against injected errors: recall per kind of error, false alarms on clean bills (including noisy vendors), dollar capture,
 * and how well the expected-recovery ranking separates bad bills from good. A ratchet fails the build when a figure gets worse than
 * `backtest.baseline.json`. Update it on purpose: `UPDATE_EVAL_BASELINE=1 npx vitest run src/lib/quant/backtest`.
 * The cases are synthetic, so this guards against regressions and shows where the audit is weak; it does not claim real-world accuracy.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { evaluate, type Report } from "./metrics";
import { makeSuite } from "./generate";

const BASELINE = path.join(import.meta.dirname, "backtest.baseline.json");
const report: Report = evaluate(makeSuite(60));
const flat = (r: Report): Record<string, number> => ({
  ...Object.fromEntries(Object.entries(r.recall).map(([k, v]) => [`recall.${k}`, v.rate])),
  ...Object.fromEntries(Object.entries(r.hikeRecall).map(([k, v]) => [`hike.${k}`, v.rate])),
  "surfaced.fp.clean": r.surfacedFalsePositive.clean.rate, "surfaced.fp.volatile": r.surfacedFalsePositive.volatile.rate, "surfaced.hike.steady": r.surfacedHike.steady.rate, "surfaced.hike.noisy": r.surfacedHike.noisy.rate,
  "fp.clean": r.falsePositive.clean.rate, "fp.volatile": r.falsePositive.volatile.rate, billPrecision: r.billPrecision.rate, dollarCapture: r.dollarCapture, rankAuc: r.rankAuc,
});
/** Higher is better for everything except the false-positive rates. */
const LOWER_IS_BETTER = (k: string) => k.startsWith("fp.") || k.startsWith("surfaced.fp.");
const TOLERANCE = 0.03;

describe("audit backtest", () => {
  it("holds the line on every figure", () => {
    const now = flat(report);
    if (process.env.UPDATE_EVAL_BASELINE === "1" || !existsSync(BASELINE)) writeFileSync(BASELINE, JSON.stringify({ figures: now, rulePrecision: Object.fromEntries(Object.entries(report.rulePrecision).map(([k, v]) => [k, { fired: v.n, right: v.flagged, rate: v.rate, lo: v.ci.lo }])) }, null, 2) + "\n");
    const base = JSON.parse(readFileSync(BASELINE, "utf8")).figures as Record<string, number>;
    const worse = Object.entries(base).filter(([k, v]) => (LOWER_IS_BETTER(k) ? now[k] > v + TOLERANCE : now[k] < v - TOLERANCE)).map(([k, v]) => `${k}: ${v.toFixed(3)} -> ${now[k]?.toFixed(3)}`);
    expect(worse, `got worse than the baseline:\n${worse.join("\n")}`).toEqual([]);
  });
  it("meets the floors a user would care about", () => {
    expect(report.recall.duplicate_invoice.rate).toBeGreaterThanOrEqual(0.95);
    expect(report.recall.arithmetic.rate).toBeGreaterThanOrEqual(0.95);
    expect(report.recall.tax_error.rate).toBeGreaterThanOrEqual(0.9);
    expect(report.recall.unexpected_fee.rate).toBeGreaterThanOrEqual(0.9);
    expect(report.hikeRecall["15%+"].rate).toBeGreaterThanOrEqual(0.9);
    expect(report.falsePositive.clean.ci.hi).toBeLessThanOrEqual(0.1);   // the upper bound, so a lucky small sample cannot pass
    expect(report.falsePositive.volatile.rate).toBeLessThanOrEqual(0.4);          // raw: the engine still raises ordinary wobble on noisy vendors
    expect(report.surfacedFalsePositive.volatile.ci.hi).toBeLessThanOrEqual(0.1); // but none of it is called supported
    expect(report.surfacedFalsePositive.clean.ci.hi).toBeLessThanOrEqual(0.1);
    expect(report.surfacedHike.steady.rate).toBeGreaterThanOrEqual(0.9);
    expect(report.rankAuc).toBeGreaterThanOrEqual(0.9);
    expect(report.dollarCapture).toBeGreaterThanOrEqual(0.85);
  });
  it("is reproducible", () => { expect(flat(evaluate(makeSuite(60)))).toEqual(flat(report)); });
});
