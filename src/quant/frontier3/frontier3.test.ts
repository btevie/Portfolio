import { describe, expect, it } from "vitest";
import { createSeedState } from "@/lib/data/seed";
import { seededRng } from "@/lib/quant/extreme/core";
import { auditAll, openFindings } from "@/lib/data/selectors";
import { eigenvalues } from "@/quant/frontier2/rkhsMmd";
import { fitHawkes, intensity, logLikelihood, MAX_ETA } from "./hawkesProcess";
import { disputeGame, feeCascade, hiddenRate, jointTail, sparseSupport, vendorGraph } from "./index";
import { effectiveSize, sirFilter } from "./particleFilter";
import { rpca, svd, svt } from "./rpcaDecomp";
import { conductance, fiedler, normalizedLaplacian } from "./spectralConductance";
import { solveStackelberg, winProb } from "./stackelbergDispute";
import { claytonTheta, fitPair, frankTau, frankTheta, gumbelTheta, kendallTau, lowerTail, pseudoObservations, upperTail, fitVine, hFunction, hInverse } from "./tailCopula";

describe("robust PCA", () => {
  const base = Array.from({ length: 12 }, (_, i) => Array.from({ length: 8 }, (_, j) => (10 + i) * (2 + j)));
  const M = base.map((r, i) => r.map((v, j) => v + ((i === 3 && j === 2) || (i === 9 && j === 6) ? 500 : 0)));
  const out = rpca(M);
  it("reconstructs L + S = M and isolates the injected overcharges", () => {
    expect(out.converged).toBe(true);
    M.forEach((r, i) => r.forEach((v, j) => expect(out.L[i][j] + out.S[i][j]).toBeCloseTo(v, 5)));
    expect(out.rank).toBe(1);
    expect(out.S[3][2]).toBeCloseTo(500, 2); expect(out.S[9][6]).toBeCloseTo(500, 2); expect(out.S[0][0]).toBeCloseTo(0, 2);
  });
  it("shrinks each singular value by the threshold", () => {
    const wide = [[3, 1, 2], [1, 4, 0]], before = svd(wide).s, after = svd(svt(wide, 1).out).s;
    before.forEach((s, k) => expect(after[k]).toBeCloseTo(Math.max(0, s - 1), 9));
    expect(rpca([[0, 0], [0, 0]]).converged).toBe(true);
  });
});

describe("Hawkes", () => {
  const clustered = [0, 1, 2, 3, 100, 101, 102, 200, 201, 202, 203, 204].map((t) => ({ t, mark: 100 }));
  const fit = fitHawkes(clustered, 300)!;
  it("is subcritical with positive intensity", () => {
    expect(fit.eta).toBeGreaterThan(0.3); expect(fit.eta).toBeLessThanOrEqual(MAX_ETA);
    expect(fit.multiplier).toBeCloseTo(1 / (1 - fit.eta), 12);
    for (let t = 0; t <= 300; t += 3) expect(intensity(t, clustered, fit)).toBeGreaterThan(0);
  });
  it("explains clusters better than a Poisson process", () => {
    expect(fit.logLik).toBeGreaterThan(logLikelihood(clustered, 300, { mu: 12 / 300, alpha: 0, beta: 1 }));
    expect(fitHawkes(clustered.slice(0, 3), 300)).toBeNull();
  });
});

describe("tail copulas", () => {
  it("inverts Kendall's tau", () => {
    expect(1 - 1 / gumbelTheta(0.4)).toBeCloseTo(0.4, 12);
    const c = claytonTheta(0.4); expect(c / (c + 2)).toBeCloseTo(0.4, 12);
    for (const tau of [-0.5, 0.3, 0.7]) expect(frankTau(frankTheta(tau))).toBeCloseTo(tau, 8);
  });
  it("keeps tail coefficients inside [0, 1]", () => {
    for (let tau = -1; tau <= 1; tau += 0.1) for (const v of [upperTail("gumbel", gumbelTheta(tau)), lowerTail("clayton", claytonTheta(tau))]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    expect(upperTail("gumbel", 2)).toBeCloseTo(2 - Math.SQRT2, 12);
    expect(upperTail("gumbel", gumbelTheta(0))).toBe(0);
  });
  it("fits paired series and refuses constant ones", () => {
    const x = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], y = [2, 1, 4, 3, 6, 5, 8, 7, 10, 9];
    expect(Math.max(...pseudoObservations(x))).toBeCloseTo(10 / 11, 12);
    expect(kendallTau(x, x)).toBe(1);
    for (const f of fitPair(x, y)!.fits) expect(Number.isFinite(f.logLik)).toBe(true);
    expect(fitPair(x, x.map(() => 1))).toBeNull();
  });
});

describe("vine copula", () => {
  it("has h-functions that invert", () => {
    for (const [f, th] of [["clayton", 2], ["gumbel", 2.5], ["frank", -4]] as const) for (const u of [0.05, 0.5, 0.95]) for (const p of [0.1, 0.5, 0.9]) expect(hFunction(f, th, hInverse(f, th, p, u), u)).toBeCloseTo(p, 8);
  });
  it("stays finite at the strongest dependence", () => {
    for (const [f, th] of [["clayton", 50], ["gumbel", 50], ["frank", 50], ["frank", -50]] as const) for (const u of [1e-10, 0.01, 0.5, 0.99, 1 - 1e-10]) for (const v of [1e-10, 0.5, 1 - 1e-10]) expect(Number.isFinite(hFunction(f, th, v, u))).toBe(true);
    const x = Array.from({ length: 20 }, (_, i) => i);
    expect(fitVine([x, x, x])!.jointSurge).toBeGreaterThan(0.8);
    expect(fitVine([x, x, x.map(() => 1)])).toBeNull();
  });
  it("separates joint surges from unrelated series", () => {
    const r = seededRng("vine"), a = Array.from({ length: 60 }, () => r());
    const tied = fitVine([a, a.map((v) => v + 0.05 * r()), a.map((v) => v + 0.05 * r())])!;
    const loose = fitVine([a, a.map(() => r()), a.map(() => r())])!;
    expect(tied.jointSurge).toBeGreaterThan(0.4); expect(loose.jointSurge).toBeLessThan(0.1);
  });
});

describe("particle filter", () => {
  const y = [1, 1.001, 0.999, 1.02, 1.04, 1.06, 1.08, 1.1, 1.4];
  const run = sirFilter(y)!;
  it("keeps weights normalised and is deterministic", () => {
    expect(run.weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    for (const s of run.steps) { expect(s.nEff).toBeGreaterThanOrEqual(1 - 1e-9); expect(s.nEff).toBeLessThanOrEqual(2000 + 1e-6); expect(s.rate.lo).toBeLessThanOrEqual(s.rate.hi); }
    expect(effectiveSize([0.25, 0.25, 0.25, 0.25])).toBeCloseTo(4, 12);
    expect(sirFilter(y)!.steps).toEqual(run.steps);
  });
  it("sees steady creep, then a jump", () => {
    expect(run.steps[7].creep.mean).toBeGreaterThan(0.005);
    expect(run.steps[8].jump).toBeGreaterThan(0.5);
    expect(run.steps[5].jump).toBeLessThan(0.5);
  });
});

describe("spectral conductance", () => {
  const A = Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, j) => (i !== j && (i < 4) === (j < 4) ? 1 : 0) as number));
  A[3][4] = A[4][3] = 0.1;
  const out = fiedler(A)!;
  it("has a symmetric PSD Laplacian with 0 = λ1 ≤ λ2", () => {
    const L = normalizedLaplacian(A), e = eigenvalues(L).reverse();
    L.forEach((r, i) => r.forEach((v, j) => expect(v).toBeCloseTo(L[j][i], 12)));
    expect(e[0]).toBeCloseTo(0, 9); for (const v of e) expect(v).toBeGreaterThan(-1e-9);
    expect(out.lambda2).toBeCloseTo(e[1], 7);
  });
  it("finds the bridge cut inside the Cheeger bounds", () => {
    expect([[0, 1, 2, 3], [4, 5, 6, 7]]).toContainEqual(out.cluster);
    expect(out.conductance).toBeCloseTo(conductance(A, new Set([0, 1, 2, 3])), 12);
    expect(out.conductance).toBeGreaterThanOrEqual(out.lower); expect(out.conductance).toBeLessThanOrEqual(out.upper);
    expect(fiedler([[0, 0], [0, 0]])).toBeNull();
  });
});

describe("Stackelberg dispute", () => {
  it("is individually rational for both sides and monotone in evidence", () => {
    let last = 0;
    for (let s = 0; s <= 1.0001; s += 0.05) {
      const g = solveStackelberg({ claimCents: 20000, sigma: s });
      expect(g.demandCents).toBeLessThanOrEqual(20000);
      if (g.credible) { expect(g.demandCents).toBeGreaterThanOrEqual(g.minCredibleCents); expect(g.demandCents).toBeLessThanOrEqual(winProb(s) * 20000 + 4000); }
      expect(g.persuasion.sendProb).toBeLessThanOrEqual(1);
      expect(g.demandCents).toBeGreaterThanOrEqual(last); last = g.demandCents;
    }
  });
  it("never demands more than a vendor holding the prior would pay", () => {
    const g = solveStackelberg({ claimCents: 100_000, sigma: 1 });
    expect(g.withheldCents).toBe(0); expect(g.demandCents).toBe(g.disclosedCents);
  });
  it("demands nothing without a credible threat", () => { expect(solveStackelberg({ claimCents: 1000, sigma: 0.2 })).toMatchObject({ credible: false, demandCents: 0 }); });
});

describe("saved bills", () => {
  it("keeps recurring charges in the pattern and isolates one overcharge", () => {
    const seed = createSeedState().invoices[0];
    const bills = Array.from({ length: 8 }, (_, n) => ({ ...seed, id: `b${n}`, date: `2026-0${n + 1}-01`, lineItems: [100, 40, 20].map((v, j) => ({ ...seed.lineItems[0], id: `l${j}`, description: `line ${"abc"[j]}`, total: String(n === 7 && j === 1 ? v + 50 : v) })) }));
    expect(sparseSupport(bills[7], bills)!.entries).toEqual([{ label: expect.any(String), cents: 5000, billed: 9000 }]);
  });
  it("finds the exact one-off on a vendor with a single kind of line", () => {
    const seed = createSeedState().invoices[0];
    const bills = [116, 116, 116, 116, 116, 116, 138].map((v, n) => ({ ...seed, id: `s${n}`, date: `2026-0${n + 1}-01`, lineItems: [{ ...seed.lineItems[0], total: String(v) }] }));
    expect(sparseSupport(bills[6], bills)).toMatchObject({ single: true, cents: 2200 });
    expect(sparseSupport(bills[5], bills)!.cents).toBe(0);
  });
  it("runs every adapter on the demo data without NaN", () => {
    const state = createSeedState(), all = openFindings(state, auditAll(state));
    for (const inv of state.invoices.filter((i) => !i.isCredit)) {
      const open = all.filter((f) => f.invoiceId === inv.id);
      const out = [sparseSupport(inv, state.invoices), feeCascade(inv, state), jointTail(inv, state.invoices), hiddenRate(inv, state.invoices), vendorGraph(inv, state.invoices), disputeGame(inv, state.invoices, open, 0)];
      expect(JSON.stringify(out, (_, v) => (typeof v === "number" && !Number.isFinite(v) ? "BAD" : v))).not.toContain("BAD");
    }
  }, 60000);
});
