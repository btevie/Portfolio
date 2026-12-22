import { describe, expect, it } from "vitest";
import { isolationScore, reconstruction } from "./anomaly";
import { diffInDiff } from "./did";
import { kalmanStep } from "./kalman";
import { rankPlans, type Usage } from "./optimizer";
import { cadence, lombScargle } from "./periodicity";

const day = (n: number) => new Date(Date.UTC(2025, 0, 1) + n * 86_400_000).toISOString().slice(0, 10);
const rows = Array.from({ length: 20 }, (_, i) => [10 + (i % 3) * 0.1, 100 + (i % 4), 5 + (i % 2)]);

describe("anomaly scores", () => {
  it("score an outlier above an ordinary row, repeatably", () => {
    const odd = [14, 190, 30];
    expect(isolationScore(rows, odd)!).toBeGreaterThan(isolationScore(rows, rows[5])! + 0.1);
    expect(isolationScore(rows, odd)).toBe(isolationScore(rows, odd));
    expect(reconstruction(rows, odd)!.percentile).toBe(1);
    expect(reconstruction(rows, odd)!.error).toBeGreaterThan(reconstruction(rows, rows[5])!.error);
  });
  it("need history", () => expect(isolationScore(rows.slice(0, 7), rows[0])).toBeNull());
});

describe("periodicity", () => {
  it("counts four-weekly billing as 13 a year, and monthly as 12", () => {
    const every = (step: number) => Array.from({ length: 8 }, (_, i) => ({ date: day(i * step), cents: 1000 }));
    expect(cadence(every(28))).toMatchObject({ fourWeekly: true, perYear: 13 });
    expect(cadence(every(30))).toMatchObject({ fourWeekly: false, perYear: 12 });
  });
  it("finds a quarterly surcharge on monthly bills, and nothing in a flat series", () => {
    const monthly = (cents: (i: number) => number) => Array.from({ length: 24 }, (_, i) => ({ date: day(Math.round(i * 30.44)), cents: cents(i) }));
    const peak = lombScargle(monthly((i) => (i % 3 === 0 ? 9000 : 5000)))!;
    expect(peak.periodDays).toBeGreaterThan(85);
    expect(peak.periodDays).toBeLessThan(98);
    expect(lombScargle(monthly(() => 5000))).toBeNull();
  });
});

it("Kalman flags a price step and ignores noise", () => {
  const noisy = [0.25, 0.252, 0.249, 0.251, 0.25, 0.248];
  expect(kalmanStep([...noisy, 0.251])!.flagged).toBe(false);
  expect(kalmanStep([...noisy, 0.29])!.flagged).toBe(true);
});

describe("difference-in-differences", () => {
  const series = (before: number, after: number) => Array.from({ length: 8 }, (_, i) => ({ date: day(i * 30), cents: i < 4 ? before : after }));
  it("removes the movement the comparison vendors also had", () => {
    const r = diffInDiff(series(10000, 13200), [series(5000, 5500)], day(120))!;
    expect(r.effect).toBeCloseTo(0.2, 6);
    expect(r.centsPerBill).toBe(2200);
    expect(r.totalCents).toBe(8800);
  });
  it("without controls is only the before/after change", () => expect(diffInDiff(series(10000, 11000), [], day(120))).toMatchObject({ controlChange: null, controls: 0 }));
});

it("ranks plans by yearly cost including standing charge", () => {
  const usage: Usage = { periods: [{ date: day(0), quantity: "100" }, { date: day(30), quantity: "100" }], perYear: 12, spanDays: 30, billedCents: 40000 };
  const ranked = rankPlans(usage, [{ name: "flat", tiers: ":0.30" }, { name: "fee", tiers: ":0.20", standingPerMonth: "5", cashback: "20" }], "EUR");
  expect(ranked.map((r) => [r.name, r.yearCents, r.firstYearCents, r.savingCents])).toEqual([["fee", 30000, 28000, 10000], ["flat", 36000, 36000, 4000]]);
});
