import { describe, expect, it } from "vitest";
import { D } from "./money";
import { benchmarkRateForYear, inflationIndexFindings } from "./inflation-index";
import { statutoryBikMaxEur, wkiStaircaseFindings } from "./wki-staircase";
import { eigenRisicoForYear, eigenRisicoQuestions, EIGEN_RISICO } from "../eigen-risico";
import { dedupedAmountAtRisk } from "./engine";
import { ctx, invoice, line } from "./eval/fixtures";
import type { AuditFinding } from "../types";

const hike = (year: number, currency = "EUR") => {
  const prev = invoice({ currency, date: `${year - 1}-06-01`, dueDate: `${year - 1}-06-30`, lines: [line("Plan", "1", "100")] });
  const cur = invoice({ currency, date: `${year}-06-01`, dueDate: `${year}-06-30`, lines: [line("Plan", "1", "130")] });
  return { cur, out: inflationIndexFindings(cur, ctx([prev, cur])) };
};

describe("inflation benchmark freshness", () => {
  it("a finalized year uses the verified Dutch annual CPI and counts as at-risk", () => {
    const { out } = hike(2025);
    expect(out).toHaveLength(1);
    expect(out[0].confidence).toBe("medium");
    expect(out[0].informational).toBeUndefined();
    expect(D(out[0].amountAtRisk).gt(0)).toBe(true);
  });
  it("does not treat the current incomplete year as a finalized annual CPI benchmark", () => {
    const { out } = hike(2026);
    expect(out).toHaveLength(1);
    expect(out[0].informational).toBe(true);
    expect(out[0].confidence).toBe("low");
    expect(out[0].amountAtRisk).toBe("0.00");
    expect(benchmarkRateForYear(2026, "EUR")).toMatchObject({ dataYear: 2025, stale: true });
  });
  it("a year with no data is not silently benchmarked against an old year", () => {
    const { out } = hike(2028);
    expect(out).toHaveLength(1);
    expect(out[0].informational).toBe(true);
    expect(out[0].confidence).toBe("low");
    expect(out[0].confidenceReason).toMatch(/stale/i);
    expect(out[0].amountAtRisk).toBe("0.00");
    expect(benchmarkRateForYear(2028, "EUR")?.stale).toBe(true);
  });
  it("non-EUR invoices get no EU HICP / CBS label", () => {
    expect(benchmarkRateForYear(2025, "USD")).toBeNull();
    expect(hike(2026, "USD").out).toEqual([]);
  });
});

describe("eigen risico data", () => {
  it("uses the dated value and flags unknown years", () => {
    expect(EIGEN_RISICO).toBe("385");
    expect(eigenRisicoForYear(2026)).toEqual({ amount: "385", stale: false });
    expect(eigenRisicoForYear(2029).stale).toBe(true);
    const inv = invoice({ date: "2029-03-01", medical: true, lines: [line("Eigen risico", "1", "385")] });
    expect(eigenRisicoQuestions(inv, [inv], undefined).join(" ")).toMatch(/no verified eigen risico amount for 2029/);
  });
});

describe("BIK staffel from data", () => {
  it("matches the statutory scale", () => {
    expect(statutoryBikMaxEur(D(100)).toFixed(2)).toBe("40.00"); // minimum
    expect(statutoryBikMaxEur(D(2500)).toFixed(2)).toBe("375.00");
    expect(statutoryBikMaxEur(D(5000)).toFixed(2)).toBe("625.00");
    expect(statutoryBikMaxEur(D(10000)).toFixed(2)).toBe("875.00");
    expect(statutoryBikMaxEur(D(1_000_000)).toFixed(2)).toBe("6775.00"); // cap
  });
  it("a later-year invoice downgrades to low confidence review", () => {
    const inv = invoice({ date: "2028-01-10", lines: [line("Plan", "1", "100"), line("Incassokosten", "1", "90", { kind: "fee" })] });
    const f = wkiStaircaseFindings(inv, ctx([inv])).find((x) => x.id.includes("nl-bik-staffel-cap"))!;
    expect(f.confidence).toBe("low");
    expect(f.classification).toBe("REVIEW_NEEDED");
  });
});

describe("dedupedAmountAtRisk", () => {
  const inv = invoice({ lines: [line("A", "1", "100"), line("B", "1", "50")] });
  const [a, b] = inv.lineItems;
  const f = (id: string, amt: string, extra: Partial<AuditFinding> = {}): AuditFinding => ({
    id, invoiceId: inv.id, ruleId: "price_history", classification: "REVIEW_NEEDED", severity: "low", title: "", explanation: "", expected: "", actual: "", difference: "",
    evidence: [], confidence: "medium", confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: amt, ...extra,
  });
  it("counts two detectors on the same line once", () => {
    const list = [f(`${inv.id}:contract_rate:rate-r1-${a.id}`, "20.00"), f(`${inv.id}:unexpected_fee:trap-X-${a.id}`, "15.00")];
    expect(dedupedAmountAtRisk(list, [inv])).toBe("20.00");
  });
  it("adds different lines and takes the largest invoice-wide finding", () => {
    const list = [f(`${inv.id}:contract_rate:rate-r1-${a.id}`, "20.00"), f(`${inv.id}:contract_rate:rate-r2-${b.id}`, "5.00"), f(`${inv.id}:price_history:increase`, "12.00"), f(`${inv.id}:price_history:cusum-regime-shift`, "10.00")];
    expect(dedupedAmountAtRisk(list, [inv])).toBe("25.00");
  });
  it("ignores informational findings, is capped at the invoice total, and never sums overlapping invoice-wide amounts", () => {
    expect(dedupedAmountAtRisk([f("x:1", "50.00", { informational: true })], [inv])).toBe("0.00");
    expect(dedupedAmountAtRisk([f("x:a", "9999.00")], [inv])).toBe(inv.total);
    expect(dedupedAmountAtRisk([f("x:a", "30.00"), f("x:b", "30.00"), f("x:c", "30.00")])).toBe("30.00");
  });
  it("sums across invoices", () => {
    const other = invoice();
    expect(dedupedAmountAtRisk([f("a:1", "10.00"), f("b:1", "7.00", { invoiceId: other.id })], [inv, other])).toBe("17.00");
  });
});
