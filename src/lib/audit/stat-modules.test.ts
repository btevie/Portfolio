import { describe, expect, it } from "vitest";
import { cusumChangePointFindings } from "./cusum";
import { forecastAnomalyFindings, forecastVendorSpend } from "./forecasting";
import { holtSeasonalFindings } from "./holt-smoothing";
import { quantOutlierFindings } from "./quant-outlier";
import { semanticNoveltyFindings } from "./semantic-novelty";
import { ctx, invoice, line, monthly, vendor } from "./eval/fixtures";

const variable = { ...vendor, billing: "variable" as const };
const run = (fn: (i: ReturnType<typeof invoice>, c: ReturnType<typeof ctx>) => unknown[], inv: ReturnType<typeof invoice>, hist: ReturnType<typeof invoice>[], v = vendor) => fn(inv, ctx([...hist, inv], v));

describe("cusum", () => {
  const slow = monthly(["100", "101", "102", "103", "104", "105", "106", "107"], { year: 2025 });
  it("fires on sustained upward drift", () => {
    const f = cusumChangePointFindings(monthly(["112"], { startMonth: 9, year: 2025 })[0], ctx([...slow]));
    expect(f.map((x) => x.id)).toEqual([expect.stringContaining("cusum-regime-shift")]);
  });
  it("stays quiet on a flat series, with too little history, and for variable vendors", () => {
    const flat = monthly(["100", "100", "100", "100", "100", "100"]);
    const next = monthly(["100"], { startMonth: 7 })[0];
    expect(run(cusumChangePointFindings, next, flat)).toEqual([]);
    expect(run(cusumChangePointFindings, next, flat.slice(0, 3))).toEqual([]);
    expect(run(cusumChangePointFindings, monthly(["300"], { startMonth: 7 })[0], flat, variable)).toEqual([]);
  });
});

describe("forecasting", () => {
  const hist = monthly(["100", "102", "104", "106", "108", "110"]);
  it("projects the next bill from the trend", () => {
    const fc = forecastVendorSpend(hist)!;
    expect(fc.sampleSize).toBe(6);
    expect(Number(fc.projectedNext)).toBeGreaterThan(110);
    expect(Number(fc.ci95Low)).toBeLessThanOrEqual(Number(fc.projectedNext));
    expect(Number(fc.ci95High)).toBeGreaterThanOrEqual(Number(fc.projectedNext));
  });
  it("flags a bill above the 95% envelope with medium confidence (its own uncertainty note limits it)", () => {
    const f = run(forecastAnomalyFindings, monthly(["200"], { startMonth: 7 })[0], hist) as { confidence: string; key?: string; id: string }[];
    expect(f).toHaveLength(1);
    expect(f[0].id).toContain("ols-ci95-breach");
    expect(f[0].confidence).toBe("medium");
  });
  it("does not flag an on-trend bill", () => {
    expect(run(forecastAnomalyFindings, monthly(["112"], { startMonth: 7 })[0], hist)).toEqual([]);
  });
});

describe("holt-smoothing", () => {
  const hist = monthly(["300", "310", "305", "290", "300", "308"]);
  it("only applies to variable vendors", () => {
    expect(run(holtSeasonalFindings, monthly(["900"], { startMonth: 7 })[0], hist)).toEqual([]);
  });
  it("flags a spike far above the seasonal forecast, not a normal bill", () => {
    const spike = run(holtSeasonalFindings, monthly(["900"], { startMonth: 7 })[0], hist, variable) as { id: string }[];
    expect(spike.map((f) => f.id).join()).toContain("holt-seasonal-spike");
    expect(run(holtSeasonalFindings, monthly(["300"], { startMonth: 7 })[0], hist, variable)).toEqual([]);
  });
});

describe("quant-outlier", () => {
  const hist = monthly(["100", "110", "95", "105", "98", "102"]);
  it("flags a total far above the robust median", () => {
    const f = run(quantOutlierFindings, monthly(["600"], { startMonth: 7 })[0], hist) as { id: string }[];
    expect(f.map((x) => x.id).join()).toContain("quant-mad-outlier");
  });
  it("does not flag a typical total or a first invoice", () => {
    expect(run(quantOutlierFindings, monthly(["104"], { startMonth: 7 })[0], hist)).toEqual([]);
    expect(run(quantOutlierFindings, invoice(), [])).toEqual([]);
  });
});

describe("semantic-novelty", () => {
  const hist = monthly(["100", "100", "100", "100", "100", "100"], { description: "Monthly platform subscription" });
  it("flags a charge label unlike anything billed before", () => {
    const inv = invoice({ date: "2026-07-01", lines: [line("Zxqv surcharge quorum", "1", "100")] });
    const f = run(semanticNoveltyFindings, inv, hist) as { id: string }[];
    expect(f.map((x) => x.id).join()).toContain("tfidf-novel");
  });
  it("accepts a familiar label, trivial amounts and thin history", () => {
    expect(run(semanticNoveltyFindings, invoice({ date: "2026-07-01", lines: [line("Monthly platform subscription", "1", "100")] }), hist)).toEqual([]);
    expect(run(semanticNoveltyFindings, invoice({ date: "2026-07-01", lines: [line("Zxqv surcharge quorum", "1", "5")] }), hist)).toEqual([]);
    expect(run(semanticNoveltyFindings, invoice({ lines: [line("Zxqv surcharge quorum", "1", "100")] }), hist.slice(0, 2))).toEqual([]);
  });
});
