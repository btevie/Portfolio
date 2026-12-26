import { describe, expect, it } from "vitest";
import { bootstrapCents } from "../level5/bootstrap";
import { nigPrior, nigSummary, nigUpdate } from "../level5/normalInverseGamma";
import { mannWhitney, signedRank } from "../level5/rankTests";
import { decompose, type MonthPoint } from "../level6/decompose";
import { pinball, scoreForecasts } from "../level6/forecastError";
import { ewmaVariance, garch11, volatilityBand, walkForward } from "../level6/volatility";
import { testLines } from "../level7/lineFdr";
import { roundingProfile } from "../level7/rounding";
import { billShock, varEs } from "../level7/shortfall";
import { recoveryValue, sampleBeta } from "../level8/recoveryValue";
import { feeCreep } from "../level8/regimeSwitch";
import { assertCents, betaInc, rng, roundCents, studentCritical, studentTwoSidedP } from "./core";

const months = (values: number[], from = 2023): MonthPoint[] => values.map((cents, i) => ({ month: `${from + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`, cents }));
const flat = (n: number, v = 10000) => Array<number>(n).fill(v);

describe("shared numerics", () => {
  it("matches known t and beta values", () => {
    expect(studentTwoSidedP(0, 5)).toBeCloseTo(1, 10);
    expect(studentTwoSidedP(1, 1)).toBeCloseTo(0.5, 8); // Cauchy
    expect(studentCritical(0.05, 10)).toBeCloseTo(2.228139, 5);
    expect(betaInc(0.3, 1, 1)).toBeCloseTo(0.3, 10);
  });
  it("refuses fractional or unsafe money and rounds halves away from zero", () => {
    expect(() => assertCents([1.5])).toThrow(RangeError);
    expect(() => assertCents([2 ** 60])).toThrow(RangeError);
    expect([roundCents(2.5), roundCents(-2.5), Object.is(roundCents(-0.2), 0)]).toEqual([3, -3, true]);
  });
});

describe("level 5", () => {
  it("bootstrap: none for n=1, indicative for n<4, exact on a constant series", () => {
    expect(bootstrapCents([])).toBeNull();
    expect(bootstrapCents([500])).toBeNull();
    expect(bootstrapCents([100, 200])).toMatchObject({ lo: 100, hi: 200, point: 150, reliable: false });
    expect(bootstrapCents([100, 200, 300])?.reliable).toBe(false);
    expect(bootstrapCents(flat(8, 4999))).toMatchObject({ point: 4999, lo: 4999, hi: 4999, reliable: true });
  });
  it("bootstrap: same seed gives the same interval in any input order, and stays in integer cents", () => {
    const x = [1001, 1999, 1500, 9999, 1200, 1300, 1111];
    const a = bootstrapCents(x, { seed: "s" })!;
    expect(bootstrapCents([...x].reverse(), { seed: "s" })).toEqual(a);
    for (const v of [a.point, a.lo, a.hi]) expect(Number.isInteger(v)).toBe(true);
    expect(a.lo).toBeGreaterThanOrEqual(1001);
    expect(a.hi).toBeLessThanOrEqual(9999);
  });
  it("Mann-Whitney: exact small-sample values", () => {
    expect(mannWhitney([1, 2, 3], [4, 5, 6])).toMatchObject({ statistic: 0, method: "exact" });
    expect(mannWhitney([1, 2, 3], [4, 5, 6])!.p).toBeCloseTo(0.1, 10); // 2 of C(6,3)=20
    expect(mannWhitney(flat(4), flat(4))!.p).toBe(1);
    expect(mannWhitney([], [1])).toBeNull();
    expect(mannWhitney([1], [2])!.p).toBe(1);
  });
  it("Mann-Whitney: ranks ignore how far an outlier is; large samples use the normal", () => {
    expect(mannWhitney([1, 2, 3], [4, 5, 6])).toEqual(mannWhitney([1, 2, 3], [4, 5, 10_000_000]));
    const a = Array.from({ length: 30 }, (_, i) => i), big = mannWhitney(a, a.map((v) => v + 100))!;
    expect(big.method).toBe("normal");
    expect(big.p).toBeLessThan(1e-6);
    expect(mannWhitney(flat(30), flat(30))!.p).toBe(1);
  });
  it("signed rank: exact values, zeros dropped", () => {
    expect(signedRank([1, 2, 3, 4, 5])).toMatchObject({ statistic: 15, n: 5, p: 2 / 32 });
    expect(signedRank([0, 0])).toBeNull();
    expect(signedRank([-5, 5])!.p).toBe(1);
    expect(signedRank([7])!.p).toBe(1);
    expect(signedRank(Array.from({ length: 50 }, (_, i) => i + 1))!).toMatchObject({ method: "normal", statistic: 1275 });
  });
  it("NIG: one at a time equals all at once, and matches the hand calculation", () => {
    const prior = { mu: 0, kappa: 1, alpha: 2, beta: 2 };
    expect(nigUpdate(prior, [2])).toEqual({ mu: 1, kappa: 2, alpha: 2.5, beta: 3 });
    const x = [1100, 900, 1050, 5000];
    const batch = nigUpdate(nigPrior(1000), x), step = x.reduce((p, v) => nigUpdate(p, [v]), nigPrior(1000));
    for (const k of ["mu", "kappa", "alpha", "beta"] as const) expect(step[k] / batch[k]).toBeCloseTo(1, 10);
    expect(nigUpdate(prior, [])).toEqual(prior);
  });
  it("NIG: a constant history narrows the range; an outlier widens it", () => {
    const calm = nigSummary(nigUpdate(nigPrior(1000), flat(11, 1000))), wild = nigSummary(nigUpdate(nigPrior(1000), [...flat(10, 1000), 9000]));
    expect(calm.mean).toBe(1000);
    expect(calm.sigma).toBeLessThan(wild.sigma);
    expect(calm.lo).toBeLessThan(1000);
  });
});

describe("level 6", () => {
  const season = (i: number) => (i % 12 === 0 ? 6000 : i % 12 === 6 ? -6000 : 0);
  it("decomposes a pure seasonal series and adds back to the input", () => {
    const series = months(Array.from({ length: 36 }, (_, i) => 20000 + season(i))), d = decompose(series)!;
    expect(d.index["01"]).toBe(6000);
    expect(d.index["07"]).toBe(-6000);
    d.trend.forEach((t, i) => expect(t + d.seasonal[i] + d.remainder[i]).toBe(series[i].cents));
    expect(d.remainder.every((v) => v === 0)).toBe(true);
  });
  it("needs 24 consecutive months", () => {
    expect(decompose(months(flat(23)))).toBeNull();
    expect(decompose([...months(flat(12)), ...months(flat(20), 2025)])).toBeNull();
  });
  it("separates a seasonal peak from a rate hike", () => {
    const base = Array.from({ length: 36 }, (_, i) => 20000 + season(i));
    expect(volatilityBand(months([...base, 26000]))!.shape).toBe("seasonal");
    expect(volatilityBand(months([...base, 36000]))!.shape).toBe("above");
  });
  it("EWMA recursion and constant or tiny series", () => {
    expect(ewmaVariance([10, 0], 0.5)).toEqual([100, 100, 50]);
    expect(ewmaVariance([])).toEqual([]);
    expect(volatilityBand(months([100]))).toBeNull();
    expect(volatilityBand(months([100, 100, 100]))).toBeNull();
    expect(volatilityBand(months(flat(12)))).toMatchObject({ shape: "usual", lo: 9804, hi: 10196 });
  });
  it("GARCH needs 24 errors, is stationary, and gives none for all-zero errors", () => {
    expect(garch11(Array(23).fill(5))).toBeNull();
    expect(garch11(Array(30).fill(0))).toBeNull();
    const r = rng(1), g = garch11(Array.from({ length: 60 }, () => (r() - 0.5) * 100))!;
    expect(g.alpha + g.beta).toBeLessThan(1);
    expect(g.next).toBeGreaterThan(0);
  });
  it("forecasts never see the month they predict", () => {
    const a = walkForward(months([100, 120, 90, 110, 130])), b = walkForward(months([100, 120, 90, 110, 999999]));
    expect(b.rows.at(-1)!.point).toBe(a.rows.at(-1)!.point);
    expect(b.rows.at(-1)!.sigma).toBe(a.rows.at(-1)!.sigma);
  });
  it("scores MAE, RMSE and pinball loss", () => {
    expect(pinball(10, 4, 0.9)).toBeCloseTo(5.4);
    expect(pinball(4, 10, 0.9)).toBeCloseTo(0.6);
    expect(scoreForecasts([])).toBeNull();
    const row = (actual: number) => ({ month: "2026-01", actual, point: 100, sigma: 10, seasonal: 0 });
    expect(scoreForecasts([row(103), row(96)])).toMatchObject({ mae: 4, rmse: 4, pinball50: 2, coverage80: 1 });
  });
});

describe("level 7", () => {
  it("VaR and ES on a known ladder, with a fractional tail", () => {
    const x = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(varEs(x, 0.95)).toEqual({ var: 95, es: 98 });
    expect(varEs(x, 0.99)).toEqual({ var: 99, es: 100 });
    expect(varEs([10, 20, 30], 0.95)).toEqual({ var: 30, es: 30 });
    expect(varEs([], 0.95)).toBeNull();
  });
  it("portfolio shock: zero for constant bills, reproducible, ES above VaR and below the ceiling", () => {
    expect(billShock([{ name: "a", history: [5, 5] }])).toBeNull();
    expect(billShock([{ name: "a", history: flat(6) }])).toMatchObject({ usual: 10000, at95: { var: 0, es: 0 }, together99: 0 });
    const list = [{ name: "a", history: [100, 110, 90, 100, 900] }, { name: "b", history: [500, 520, 480, 500, 505] }];
    const s = billShock(list, { seed: "x" })!;
    expect(billShock([...list].reverse(), { seed: "x" })).toEqual(s);
    expect(s.at95.es).toBeGreaterThanOrEqual(s.at95.var);
    expect(s.at99.es).toBeGreaterThanOrEqual(s.at95.es);
    expect(s.together95).toBeGreaterThanOrEqual(s.at95.es);
  });
  it("line tests: flags the outlier only, skips short histories, survives zero variance", () => {
    const h = [1000, 1010, 990, 1005, 995, 1000];
    const out = testLines([{ label: "ok", cents: 1002, history: h }, { label: "bad", cents: 2000, history: h }, { label: "new", cents: 9, history: [1, 2] }]);
    expect(out.map((l) => [l.label, l.flagged])).toEqual([["ok", false], ["bad", true]]);
    expect(out[1].q).toBeGreaterThanOrEqual(out[1].p);
    expect(testLines([{ label: "c", cents: 1000, history: flat(5, 1000) }])[0]).toMatchObject({ t: 0, p: 1, flagged: false });
    expect(testLines([])).toEqual([]);
  });
  it("rounding profile", () => {
    expect(roundingProfile([])).toBeNull();
    expect(roundingProfile([500, 500, 500, 1250, 333])).toEqual({ n: 5, wholeShare: 0.6, halfShare: 0.8, repeated: [{ cents: 500, count: 3 }] });
  });
});

describe("level 8", () => {
  it("regime: constant is stable, one jump is not enough, sustained growth is creep", () => {
    expect(feeCreep(flat(5))).toBeNull();
    expect(feeCreep(flat(12))!.state).toBe("stable");
    expect(feeCreep([...flat(11), 90000])!.state).toBe("stable");
    expect(feeCreep(Array.from({ length: 14 }, (_, i) => 1000 + 40 * i))!.state).toBe("fee-creep");
    expect(feeCreep(flat(8, 0))!.state).toBe("stable");
  });
  const input = { claimCents: 12345, wins: 0, losses: 0, shares: [], priorWin: 0.5, seed: "t" };
  it("recovery: exact-cent analytic EV, ordered percentiles, reproducible", () => {
    const v = recoveryValue(input)!;
    expect(v.ev).toBe(Math.round(12345 * 0.5 * 0.9));
    expect(recoveryValue(input)).toEqual(v);
    expect(recoveryValue({ ...input, seed: "u" })!.ev).toBe(v.ev);
    expect(v.p10).toBeLessThanOrEqual(v.p50);
    expect(v.p50).toBeLessThanOrEqual(v.p90);
    expect(v.p90).toBeLessThanOrEqual(12345);
    for (const c of [v.p10, v.p50, v.p90]) expect(Number.isInteger(c)).toBe(true);
    expect(Math.abs(v.nothing - 0.5)).toBeLessThan(0.02);
  });
  it("recovery: own record moves the odds; nothing claimed gives none", () => {
    expect(recoveryValue({ ...input, losses: 20 })!.ev).toBeLessThan(recoveryValue({ ...input, wins: 20, shares: Array(20).fill(1) })!.ev);
    expect(recoveryValue({ ...input, claimCents: 0 })).toBeNull();
    expect(recoveryValue({ ...input, claimCents: 1 })!.p90).toBeLessThanOrEqual(1);
  });
  it("Beta sampler has the right mean, including shapes under 1", () => {
    for (const [a, b] of [[2, 6], [0.4, 0.4]]) {
      const r = rng(9), x = Array.from({ length: 20000 }, () => sampleBeta(a, b, r));
      expect(x.reduce((s, v) => s + v, 0) / x.length).toBeCloseTo(a / (a + b), 1);
    }
  });
});
