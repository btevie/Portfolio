import { describe, expect, it } from "vitest";
import { createSeedState } from "@/lib/data/seed";
import { auditAll, openFindings } from "@/lib/data/selectors";
import { gaussian, normInv, seededRng } from "@/lib/quant/extreme/core";
import { eigenvalues } from "@/quant/frontier2/rkhsMmd";
import { fitDpmm } from "./dirichletMixture";
import { ACTIONS, ASSUMED, LEVELS, actionValues, solve, type Params } from "./hjbControl";
import { billingFlow, billingRegimes, billingSpectrum, holdPolicy, priceRoughness, tailDiscrepancy } from "./index";
import { analyzeSpectrum, correlation, mpDensity, mpEdges, standardize, twEdge } from "./rmtSpectrum";
import { ar1, classify, detrend, expectedRS, hurstRS, hurstVariogram, roughness } from "./roughMeanReversion";
import { cfPoly, cornishFisher, fitRef, gammaDraw, ksd2, ksdTest, score, steinKernel, tailVar } from "./steinDiscrepancy";
import { directed, flow, quantileStates, transferEntropy } from "./transferEntropy";

const noise = (seed: string, n: number, d = 1) => { const r = seededRng(seed); return Array.from({ length: n }, () => Array.from({ length: d }, () => gaussian(r))); };

describe("Marchenko–Pastur spectrum", () => {
  it("has the textbook edges and a density that integrates to 1", () => {
    const e = mpEdges(50, 200); expect(e.q).toBe(0.25); expect(e.lower).toBeCloseTo(0.25, 12); expect(e.upper).toBeCloseTo(2.25, 12);
    expect(mpEdges(10, 40, 4).upper).toBeCloseTo(9, 12);
    let area = 0; const h = 1e-4;
    for (let x = e.lower; x < e.upper; x += h) area += mpDensity(x + h / 2, 0.25) * h;
    expect(area).toBeCloseTo(1, 2);
    expect(twEdge(50, 200)).toBeGreaterThan(e.upper);
  });
  it("standardises to unit variance and a correlation matrix with unit diagonal and trace p", () => {
    const { Z, kept } = standardize([[1, 5, 2], [2, 5, 4], [3, 5, 9], [4, 5, 1]]);
    expect(kept).toEqual([0, 2]);
    const C = correlation(Z); expect(C[0][0]).toBeCloseTo(1, 12); expect(C[1][1]).toBeCloseTo(1, 12); expect(C[0][1]).toBeCloseTo(C[1][0], 12);
    const lam = eigenvalues(C); expect(lam[0] + lam[1]).toBeCloseTo(2, 9);
  });
  it("finds no spike in pure noise and one spike when every series shares a factor", () => {
    const X = noise("mp-noise", 400, 20);
    const flat = analyzeSpectrum(X)!; expect(flat.spikes).toBe(0); expect(flat.eigenvalues[0]).toBeLessThan(flat.edges.twUpper);
    const f = noise("mp-factor", 400, 1), planted = X.map((r, t) => r.map((v) => v + 1.2 * f[t][0]));
    const hit = analyzeSpectrum(planted)!;
    expect(hit.spikes).toBe(1); expect(hit.aboveBulk).toBe(1); expect(hit.eigenvalues[0]).toBeGreaterThan(hit.edges.twUpper * 2);
    expect(hit.spikeShare).toBeGreaterThan(0.4);
    expect(hit.loadings.every((w) => w > 0)).toBe(true);
    expect(hit.eigenvalues.reduce((a, b) => a + b, 0)).toBeCloseTo(20, 6);
  });
  it("needs enough data", () => { expect(analyzeSpectrum([[1, 2], [2, 1]])).toBeNull(); });
});

describe("transfer entropy", () => {
  const rng = seededRng("te"), x = Array.from({ length: 1500 }, () => (rng() < 0.5 ? 0 : 1));
  const y = [0, ...x.slice(0, -1)];
  it("is ≈ 1 bit when Y copies the previous X, and ≈ 0 the other way", () => {
    expect(transferEntropy(x, y)).toBeGreaterThan(0.98); expect(transferEntropy(x, y)).toBeLessThanOrEqual(1.0001);
    expect(transferEntropy(y, x)).toBeLessThan(0.02);
  });
  it("is never negative and is zero for a constant source", () => {
    expect(transferEntropy(x.map(() => 0), y)).toBeCloseTo(0, 12);
    for (const s of ["a", "b", "c"]) { const r = seededRng(s); expect(transferEntropy(Array.from({ length: 60 }, () => Math.floor(r() * 3)), Array.from({ length: 60 }, () => Math.floor(r() * 3)))).toBeGreaterThanOrEqual(0); }
  });
  it("matches a hand count", () => {
    // y' = x exactly, x alternates 0,1: p(y'|y,x) is 1 while p(y'|y) = 1/2 for y... here y = x lagged so y' is fixed by y alone → 0 extra bits.
    expect(transferEntropy([0, 1, 0, 1, 0, 1, 0, 1], [1, 0, 1, 0, 1, 0, 1, 0])).toBeCloseTo(0, 12);
    // x random-looking, y' = x: all four (y,x) cells hold y' deterministically → TE = H(y'|y) = 1 bit.
    const xs = [0, 0, 1, 1, 0, 1, 1, 0, 0, 0, 1, 1, 1, 0, 1, 0], ys = [0, ...xs.slice(0, -1)];
    expect(transferEntropy(xs, ys)).toBeGreaterThan(0.5);
  });
  it("names the leader only when the shuffle test backs it, and ΔTE is antisymmetric", () => {
    const f = flow(x.slice(0, 400), y.slice(0, 400), { draws: 100 })!;
    expect(f.leader).toBe("x"); expect(f.xy.p).toBeLessThan(0.02); expect(f.yx.p).toBeGreaterThan(0.05); expect(f.delta).toBeGreaterThan(0.9);
    const back = flow(y.slice(0, 400), x.slice(0, 400), { draws: 100 })!;
    expect(back.delta).toBeCloseTo(-f.delta, 6); expect(back.leader).toBe("y");
    const r = seededRng("indep"), a = Array.from({ length: 300 }, () => r()), b = Array.from({ length: 300 }, () => r());
    expect(flow(a, b, { draws: 100 })!.leader).toBe("none");
    expect(flow([1, 2, 3], [1, 2, 3])).toBeNull();
  });
  it("is deterministic and keeps tied values in one state", () => {
    expect(directed(x.slice(0, 200), y.slice(0, 200), { draws: 50 })).toEqual(directed(x.slice(0, 200), y.slice(0, 200), { draws: 50 }));
    expect(quantileStates([0, 0, 0, 0, 0, 0, 5, 9], 2)).toEqual([0, 0, 0, 0, 0, 0, 1, 1]);
  });
});

/** Fractional Gaussian noise by Cholesky of its autocovariance, cumulated to a fractional Brownian path. */
function fbm(H: number, n: number, seed: string): number[] {
  const g = (k: number) => 0.5 * (Math.abs(k + 1) ** (2 * H) - 2 * Math.abs(k) ** (2 * H) + Math.abs(k - 1) ** (2 * H));
  const L = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) { let s = g(i - j); for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k]; L[i][j] = i === j ? Math.sqrt(s) : s / L[j][j]; }
  const r = seededRng(seed), w = Array.from({ length: n }, () => gaussian(r)); let acc = 0;
  return L.map((row) => { acc += row.reduce((s, c, k) => s + c * w[k], 0); return acc; });
}
describe("Hurst exponent and mean reversion", () => {
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const avg = (H: number) => mean(["a", "b", "c", "d", "e", "f"].map((s) => roughness(fbm(H, 160, `${H}${s}`))!.H));
  it("orders rough, diffusive and smooth paths and classifies them", () => {
    const low = avg(0.25), mid = avg(0.5), high = avg(0.8);
    expect(low).toBeLessThan(mid); expect(mid).toBeLessThan(high);
    expect(low).toBeLessThan(0.45); expect(Math.abs(mid - 0.5)).toBeLessThan(0.12); expect(high).toBeGreaterThan(0.6);
    expect([classify(0.3), classify(0.5), classify(0.52), classify(0.8)]).toEqual(["anti-persistent", "diffusive", "diffusive", "persistent"]);
  });
  it("variogram gives exactly H = 1 for a straight line and ignores a linear trend after detrending", () => {
    expect(hurstVariogram(Array.from({ length: 40 }, (_, i) => 3 * i))!.H).toBeCloseTo(1, 10);
    const d = detrend(Array.from({ length: 30 }, (_, i) => 5 + 2 * i)); expect(d.slope).toBeCloseTo(2, 10); d.resid.forEach((v) => expect(Math.abs(v)).toBeLessThan(1e-9));
    expect(roughness(Array.from({ length: 30 }, (_, i) => 5 + 2 * i))).toBeNull();
  });
  it("corrects R/S for small samples", () => {
    expect(expectedRS(2)).toBeCloseTo(1, 12); // one step of ±: R/S = 1
    expect(expectedRS(10)).toBeGreaterThan(expectedRS(5));
    const r = seededRng("rs"), noise = Array.from({ length: 400 }, () => gaussian(r)); let acc = 0;
    expect(Math.abs(hurstRS(noise.map((v) => (acc += v)))!.H - 0.5)).toBeLessThan(0.12);
  });
  it("recovers the AR(1) coefficient and half-life exactly on a noiseless decay", () => {
    const x = Array.from({ length: 30 }, (_, t) => 0.5 ** t);
    expect(ar1(x)).toBeCloseTo(0.5, 12);
    expect(ar1([0, 0, 0])).toBeNull();
  });
  it("gives a half-life and a drift that closes the gap to the trend", () => {
    const r = seededRng("ou"); let e = 0;
    const level = Array.from({ length: 80 }, (_, t) => 100 + 0.5 * t + (e = 0.6 * e + gaussian(r)));
    const out = roughness(level)!;
    expect(out.phi).toBeGreaterThan(0.3); expect(out.halfLife).toBeCloseTo(Math.log(0.5) / Math.log(out.phi), 12); expect(out.halfLife).toBeGreaterThan(0);
    expect(out.slope).toBeCloseTo(0.5, 0);
    const gap = detrend(level).resid[79];
    expect(out.drift(0)).toBe(0);
    // far ahead: trend only, the gap has fully reverted
    expect(out.drift(200)).toBeCloseTo(out.slope * 200 - gap, 6);
    expect(roughness(level.slice(0, 15))).toBeNull();
  });
});

describe("HJB dispute control", () => {
  const base: Params = { ...ASSUMED, claimCents: 40_000, weeks: 12 };
  it("satisfies the Bellman equation at every state and never drops below settling now", () => {
    const s = solve(base, { week: 0, level: LEVELS, coop: 1 });
    for (let t = 0; t < base.weeks; t++) for (let l = 0; l <= LEVELS; l++) for (const c of [0, 1, 2] as const) {
      const q = actionValues(base, t, l, c, s.V[t + 1]), allowed = ACTIONS.flatMap((a) => (q[a] === null ? [] : [q[a]!]));
      expect(s.V[t][l][c]).toBeCloseTo(Math.max(...allowed), 9);
      expect(q[s.policy[t][l][c]]).toBeCloseTo(s.V[t][l][c], 9);
      expect(s.V[t][l][c]).toBeGreaterThanOrEqual(base.settleShare[c] * l * (base.claimCents / LEVELS) - 1e-9);
    }
    for (const c of [0, 1, 2] as const) expect(s.V[base.weeks][LEVELS][c]).toBe(0);
  });
  it("is worth more with more pending and with a friendlier vendor", () => {
    const s = solve(base, { week: 0, level: LEVELS, coop: 1 });
    for (let t = 0; t < base.weeks; t++) for (const c of [0, 1, 2] as const) for (let l = 0; l < LEVELS; l++) expect(s.V[t][l + 1][c]).toBeGreaterThanOrEqual(s.V[t][l][c] - 1e-9);
    for (let t = 0; t < base.weeks; t++) for (let l = 0; l <= LEVELS; l++) for (const c of [0, 1] as const) expect(s.V[t][l][c + 1]).toBeGreaterThanOrEqual(s.V[t][l][c] - 1e-9);
  });
  it("settles on the last week, escalates a large claim when time allows, and cannot escalate without time", () => {
    for (const c of [0, 1, 2] as const) expect(solve({ ...base, weeks: 1 }, { week: 0, level: LEVELS, coop: c }).action).toBe("Settle");
    expect(solve({ ...base, weeks: 2 }, { week: 0, level: LEVELS, coop: 0 }).q.Escalate).toBeNull();
    expect(solve({ ...base, weeks: 3 }, { week: 0, level: LEVELS, coop: 0 }).q.Escalate).not.toBeNull();
    // Three weeks left is just enough to escalate; a cheap dispute round first would leave only settling.
    const big = solve({ ...base, claimCents: 400_000, weeks: 3 }, { week: 0, level: LEVELS, coop: 0 });
    expect(big.action).toBe("Escalate"); expect(big.value).toBeCloseTo(big.q.Escalate!, 9);
    // With months to spare the same claim is worth a cheap dispute round first: a concession is certain money, escalating is a gamble.
    expect(solve({ ...base, claimCents: 400_000, weeks: 20 }, { week: 0, level: LEVELS, coop: 0 }).action).toBe("Dispute");
  });
  it("disputes a mid-size claim with a responsive vendor and holds when nothing is pending", () => {
    expect(solve({ ...base, claimCents: 100_000, weeks: 12 }, { week: 0, level: LEVELS, coop: 2 }).action).toBe("Dispute");
    const none = solve(base, { week: 0, level: 0, coop: 1 }); expect(none.action).toBe("Hold"); expect(none.value).toBe(0);
  });
  it("late fees only lower the value of waiting", () => {
    const a = solve({ ...base, penaltyRate: 0 }, { week: 0, level: LEVELS, coop: 1 }), b = solve({ ...base, penaltyRate: 0.05 }, { week: 0, level: LEVELS, coop: 1 });
    expect(a.q.Hold!).toBeGreaterThan(b.q.Hold!); expect(a.value).toBeGreaterThanOrEqual(b.value);
  });
});

describe("Dirichlet-process mixture", () => {
  const blob = (seed: string, c: number[], n: number, sd = 0.15) => { const r = seededRng(seed); return Array.from({ length: n }, () => c.map((m) => m + sd * gaussian(r))); };
  const X = [...blob("b1", [-3, -3, 0, 0], 20), ...blob("b2", [3, 0, 3, 0], 20), ...blob("b3", [0, 3, -3, 3], 20)];
  it("finds three regimes and calls a far-away bill an orphan but a typical one ordinary", () => {
    const far = fitDpmm(X, [8, 8, 8, 8])!, mid = fitDpmm(X, [3, 0, 3, 0])!;
    expect(far.kMode).toBe(3); expect(far.kMean).toBeGreaterThan(2.8); expect(far.kMean).toBeLessThan(3.5);
    expect(far.orphan!).toBeGreaterThan(0.95); expect(mid.orphan!).toBeLessThan(0.1);
    expect(far.clusters.map((c) => c.size).sort()).toEqual([20, 20, 20]);
    expect(far.kDist.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });
  it("stick-breaking weights plus the leftover stick sum to 1 and follow cluster size", () => {
    const out = fitDpmm(X, undefined, { truncation: 10 })!;
    expect(out.weights.reduce((a, b) => a + b, 0) + out.leftover).toBeCloseTo(1, 12);
    expect(out.weights.every((w) => w > 0)).toBe(true); expect(out.weights[0]).toBeGreaterThan(0.25); expect(out.leftover).toBeLessThan(0.2);
    expect(out.orphan).toBeNull();
  });
  it("opens more clusters for a larger concentration α, and is deterministic", () => {
    const pts = noise("dp-noise", 40, 4);
    expect(fitDpmm(pts, undefined, { alpha: 5 })!.kMean).toBeGreaterThan(fitDpmm(pts, undefined, { alpha: 0.05 })!.kMean);
    expect(fitDpmm(X, [8, 8, 8, 8])).toEqual(fitDpmm(X, [8, 8, 8, 8]));
    expect(fitDpmm([[1]])).toBeNull(); expect(fitDpmm(X, undefined, { alpha: 0 })).toBeNull();
  });
});

describe("Stein discrepancy and Cornish–Fisher", () => {
  const draw = (seed: string, n: number, f: (r: () => number) => number) => { const r = seededRng(seed); return Array.from({ length: n }, () => f(r)); };
  it("has the right scores and a Stein kernel that matches the analytic form", () => {
    expect(score({ kind: "normal", mu: 2, sigma: 3 }, 5)).toBeCloseTo(-1 / 3, 12);
    expect(score({ kind: "gamma", shape: 3, scale: 2 }, 4)).toBeCloseTo(2 / 4 - 0.5, 12);
    // at x = y the kernel is s² + 1/h²
    expect(steinKernel({ kind: "normal", mu: 0, sigma: 1 }, 1.5, 1.5, 2)).toBeCloseTo(1.5 ** 2 + 1 / 4, 12);
    // E_p[uₚ] = 0: averaged over draws from the reference itself it vanishes
    const r = { kind: "normal", mu: 0, sigma: 1 } as const, x = draw("stein0", 400, (g) => gaussian(g));
    expect(Math.abs(ksd2(x, r, 1)!)).toBeLessThan(0.02);
  });
  it("separates a right reference from a wrong one", () => {
    const normal = draw("n", 80, (g) => 10 + 2 * gaussian(g)), skewed = draw("s", 80, (g) => 4 * (-Math.log(1 - g())) ** 2);
    expect(ksdTest(normal, "normal", { draws: 100 })!.p).toBeGreaterThan(0.05);
    expect(ksdTest(skewed, "normal", { draws: 100 })!.p).toBeLessThan(0.05);
    expect(ksdTest(draw("g", 80, (g) => gammaDraw(g, 3, 2)), "gamma", { draws: 100 })!.p).toBeGreaterThan(0.05);
    expect(ksdTest(skewed, "normal", { draws: 100 })!.ksd2).toBeGreaterThan(ksdTest(normal, "normal", { draws: 100 })!.ksd2);
  }, 30000);
  it("refuses a gamma for non-positive data and a flat series", () => {
    expect(fitRef([1, -1, 2, 3], "gamma")).toBeNull(); expect(ksdTest([1, 1, 1, 1], "normal")).toBeNull();
    expect(ksd2([1, 2, -3], { kind: "gamma", shape: 2, scale: 1 })).toBeNull();
  });
  it("samples gamma with the right mean and variance", () => {
    const x = draw("gm", 4000, (g) => gammaDraw(g, 2.5, 3)), m = x.reduce((a, b) => a + b, 0) / x.length, v = x.reduce((a, b) => a + (b - m) ** 2, 0) / x.length;
    expect(m).toBeCloseTo(7.5, 0); expect(v).toBeGreaterThan(18); expect(v).toBeLessThan(26);
    expect(draw("gs", 500, (g) => gammaDraw(g, 0.4, 1)).every((v) => v > 0)).toBe(true);
  });
  it("is the plain normal quantile with no skew or kurtosis, and follows the published formula", () => {
    const z = normInv(0.95); expect(cornishFisher(0.95, 0, 0).zcf).toBe(z);
    const a = 1.2, b = 0.7;
    expect(cornishFisher(0.95, a, b).zcf).toBeCloseTo(z + ((z * z - 1) / 6) * a + ((z ** 3 - 3 * z) / 24) * b - ((2 * z ** 3 - 5 * z) / 36) * a * a, 12);
    expect(cfPoly(0, 0.9, 1)).toBeCloseTo(-0.15, 12); // the median of a right-skewed law sits below its mean
  });
  it("is close to the true tail of a skewed law and closer than the normal", () => {
    // standardised Exp(1): γ₁ = 2, γ₂ = 6, true 95% point (−ln 0.05 − 1) = 1.9957
    const cf = cornishFisher(0.95, 2, 6), truth = -Math.log(0.05) - 1;
    expect(Math.abs(cf.zcf - truth)).toBeLessThan(0.05); expect(Math.abs(cf.zcf - truth)).toBeLessThan(Math.abs(cf.z - truth) / 5);
    expect(cf.valid).toBe(true);
  });
  it("falls back to the normal quantile when the expansion stops being monotone", () => {
    const bad = cornishFisher(0.999, 0, -1.8); expect(bad.valid).toBe(false); expect(bad.zcf).toBe(bad.z);
  });
  it("puts the Cornish–Fisher value above the normal one for a right-skewed bill series", () => {
    const x = draw("tail", 3000, (g) => 100 + 15 * -Math.log(1 - g())), t = tailVar(x)!;
    expect(t.skew).toBeGreaterThan(1); expect(t.varCf).toBeGreaterThan(t.varNormal);
    const truth = 100 + 15 * -Math.log(0.05); // exact 95% point of the law the draws come from
    expect(Math.abs(t.varCf - truth)).toBeLessThan(Math.abs(t.varNormal - truth) / 2);
    expect(tailVar([1, 2, 3])).toBeNull(); expect(tailVar(Array(10).fill(4))).toBeNull();
  });
});

describe("level-4 wiring on the demo data", () => {
  const state = createSeedState(), inv = state.invoices.find((i) => i.id === "inv-northwind-7")!;
  const open = openFindings(state, auditAll(state)).filter((f) => f.invoiceId === inv.id);
  it("reads every module without NaN or Infinity", () => {
    const parts = { s: billingSpectrum(inv, state.invoices), f: billingFlow(inv, state.invoices), r: priceRoughness(inv, state.invoices), h: holdPolicy(inv, state, open, "2026-11-20"), d: billingRegimes(inv, state.invoices), t: tailDiscrepancy(inv, state.invoices) };
    expect(JSON.stringify(parts)).not.toMatch(/NaN|Infinity/);
    expect(parts.s!.periods).toBeGreaterThan(0);
    expect(parts.f.out).toBeNull(); expect(parts.t.ksd).toBeNull();
  });
  it("fits the regimes on earlier bills only, so the bill being judged cannot vouch for itself", () => {
    const bills = state.invoices.filter((i) => i.vendorId === inv.vendorId && i.currency === inv.currency && !i.isCredit).sort((a, b) => a.date.localeCompare(b.date));
    const odd = { ...bills[bills.length - 1], id: "odd", total: "99999.00", date: "2027-01-01" }, out = billingRegimes(odd, [...bills.slice(0, -1), odd]);
    expect(out.out!.n).toBe(bills.length - 2); expect(out.out!.orphan!).toBeGreaterThan(0.9);
  });
  it("keeps level-4 reads from changing the saved state", () => {
    const before = JSON.stringify(state);
    billingSpectrum(inv, state.invoices); billingRegimes(inv, state.invoices); holdPolicy(inv, state, open, "2026-11-20");
    expect(JSON.stringify(state)).toBe(before);
  });
});
