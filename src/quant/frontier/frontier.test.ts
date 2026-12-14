import { describe, expect, it } from "vitest";
import { createSeedState } from "@/lib/data/seed";
import { calibrate, eBH, eProcess, everCrossed, grapaBet } from "./eValueMartingale";
import { buildComplex, decompose, dot, mul, mulT } from "./hodgeLedger";
import { digamma, fisherBeta, fisherRaoBeta, fisherRaoGaussian, naturalStepBeta, naturalStepGaussian, trigamma } from "./infoGeometry";
import { drift, feeFlows, geometry, ledgerShape, stopping, topology, wealth } from "./index";
import { actionValues, ASSUMED, horizonFrom, LEVELS, sepaRefundBy, solve, type Action, type Model } from "./optimalStopping";
import { billingDrift, exactW2, sinkhorn, wasserstein2 } from "./optimalTransport";
import { addZ2, boundary1, bottleneck, landscape, persistence, rips, splitBelowLimit } from "./persistentHomology";

/** Small seeded generator: tests are the same on every run. */
const rng = (seed: number) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);

describe("optimal transport", () => {
  it("conserves both marginals, even when stopped early", () => {
    const a = [0.5, 0.3, 0.2], b = [0.1, 0.4, 0.25, 0.25];
    const C = a.map((_, i) => b.map((__, j) => (i - j) ** 2));
    for (const iterations of [1, 500]) {
      const { plan } = sinkhorn(a, b, C, 0.05, iterations);
      plan.forEach((row, i) => expect(sum(row)).toBeCloseTo(a[i], 12));
      b.forEach((bj, j) => expect(sum(plan.map((r) => r[j]))).toBeCloseTo(bj, 12));
      expect(Math.min(...plan.flat())).toBeGreaterThanOrEqual(0);
    }
  });
  it("approximates the exact distance and is zero for identical samples", () => {
    const x = [0, 1, 2], y = [1, 2, 3];
    expect(exactW2(x, y)).toBeCloseTo(1, 12);
    expect(wasserstein2(x, y, 0.01).distance).toBeCloseTo(1, 2);
    expect(wasserstein2(x, x).distance).toBeCloseTo(0, 6);
  });
  it("sees a reshaped bill whose mean and median are unchanged", () => {
    const usual = [90, 100, 110];
    const d = billingDrift([10, 100, 190], [usual, [91, 100, 109], usual, [89, 100, 111]])!;
    expect(d.drifted).toBe(true);
    expect(billingDrift(usual, [usual, usual, usual, usual])!.drifted).toBe(false);
  });
});

describe("e-process", () => {
  it("uses a calibrator with expectation 1 and a bet that keeps the supermartingale property", () => {
    const n = 200_000;
    let mean = 0;
    for (let i = 0; i < n; i++) mean += calibrate(((i + 0.5) / n)) / n;
    expect(mean).toBeLessThanOrEqual(1);
    expect(mean).toBeGreaterThan(0.99);
    const lambda = grapaBet([3, 0.6, 2]);
    expect(1 + lambda * (mean - 1)).toBeLessThanOrEqual(1);
  });
  it("averages at most 1 over every ordering of the same bills", () => {
    const orders = (v: number[]): number[][] => (v.length < 2 ? [v] : v.flatMap((x, i) => orders([...v.slice(0, i), ...v.slice(i + 1)]).map((r) => [x, ...r])));
    for (const bag of [[1, 2, 3, 4, 5, 6], [5, 5, 5, 7, 7, 9]]) {
      const all = orders(bag);
      for (let t = 0; t < bag.length; t++) expect(sum(all.map((o) => eProcess(o)[t].wealth)) / all.length).toBeLessThanOrEqual(1 + 1e-12);
    }
  });
  it("rarely crosses 1/alpha on exchangeable data, and does on a sustained climb", () => {
    const r = rng(7);
    const runs = 2000;
    let crossed = 0;
    for (let k = 0; k < runs; k++) if (everCrossed(eProcess(Array.from({ length: 40 }, r)), 0.05) >= 0) crossed++;
    expect(crossed / runs).toBeLessThanOrEqual(0.05);
    expect(everCrossed(eProcess(Array.from({ length: 40 }, (_, i) => 100 + i)))).toBeGreaterThan(0);
  });
  it("bets using the past only", () => {
    expect(eProcess([1, 2, 3, 99])[2].lambda).toBe(eProcess([1, 2, 3, 0])[2].lambda);
    expect(eBH([100, 1, 50], 0.05)).toEqual([0, 2]);
    expect(eBH([100, 1, 20], 0.05)).toEqual([0]);
  });
});

describe("optimal stopping", () => {
  const m: Model = { ...ASSUMED, claim: 200, offer: 1, weeks: 3, daysSent: 21 };
  it("is a Snell envelope: never below any action", () => {
    const s = solve(m);
    for (let k = 0; k < 3; k++) LEVELS.forEach((_, l) => {
      const q = Object.values(actionValues(m, k, l, s.value[k + 1]));
      expect(s.value[k][l]).toBeCloseTo(Math.max(...q), 9);
    });
  });
  it("matches a brute-force search over every policy", () => {
    const small: Model = { ...m, weeks: 2 };
    const best = (k: number, l: number): number => {
      if (k === 2) return LEVELS[l] * small.claim;
      const next = LEVELS.map((_, n) => best(k + 1, n));
      return Math.max(...(["Wait", "Counter", "Escalate", "Settle"] as Action[]).map((a) => actionValues(small, k, l, next)[a] ?? -Infinity));
    };
    expect(solve(small).worth).toBeCloseTo(best(0, small.offer), 9);
  });
  it("settles a full offer, and cannot escalate before the external stage", () => {
    expect(solve({ ...m, offer: 4 }).now).toBe("Settle");
    expect(solve({ ...m, daysSent: 0 }).values.Escalate).toBeUndefined();
  });
  it("takes the earliest entered deadline", () => {
    expect(sepaRefundBy("2026-12-01")).toBe("2027-01-26");
    expect(horizonFrom("2026-12-05", [{ date: "2027-02-01", source: "a" }, { date: "2026-12-19", source: "b" }]).weeks).toBe(2);
    expect(horizonFrom("2026-12-05", []).source).toContain("assumed");
  });
});

describe("Hodge decomposition", () => {
  const c = buildComplex([{ from: "you", to: "a", amount: 10 }, { from: "a", to: "b", amount: 5 }, { from: "you", to: "b", amount: 2 }, { from: "b", to: "c", amount: 4 }, { from: "c", to: "d", amount: 4 }, { from: "d", to: "a", amount: 4 }]);
  const h = decompose(c);
  it("has boundary of a boundary zero", () => {
    c.triangles.forEach((_, t) => expect(mul(c.B1, c.B2.map((r) => r[t])).every((v) => v === 0)).toBe(true));
  });
  it("splits into orthogonal parts that add back up", () => {
    expect(dot(h.gradient, h.curl)).toBeCloseTo(0, 8);
    expect(dot(h.gradient, h.harmonic)).toBeCloseTo(0, 8);
    expect(dot(h.curl, h.harmonic)).toBeCloseTo(0, 8);
    c.y.forEach((v, i) => expect(h.gradient[i] + h.curl[i] + h.harmonic[i]).toBeCloseTo(v, 9));
    expect(mul(c.B1, h.harmonic).every((v) => Math.abs(v) < 1e-8)).toBe(true);
    expect(mulT(c.B2, h.harmonic, c.triangles.length).every((v) => Math.abs(v) < 1e-8)).toBe(true);
    expect(h.energy.harmonic).toBeGreaterThan(0.1);
  });
  it("finds no loop in a tree, and one when a fee names another vendor", () => {
    expect(decompose(buildComplex([{ from: "you", to: "a", amount: 3 }, { from: "you", to: "b", amount: 4 }])).loopShare).toBeCloseTo(0, 10);
    const inv = createSeedState().invoices[0];
    const bill = (vendorId: string, description: string) => ({ ...inv, vendorId, lineItems: [{ id: "l", description, quantity: "1", unitPrice: "9", total: "9", kind: "fee" as const }] });
    const flows = feeFlows([bill("a", "Handling via Beacon Freight"), bill("b", "Fee")], inv.currency, [{ id: "a", name: "Acme Hosting" }, { id: "b", name: "Beacon Freight" }]);
    expect(decompose(buildComplex(flows)).loopShare).toBeGreaterThan(0);
  });
});

describe("information geometry", () => {
  it("has correct special functions and a positive definite metric", () => {
    expect(digamma(1)).toBeCloseTo(-0.5772156649, 8);
    expect(trigamma(1)).toBeCloseTo(Math.PI ** 2 / 6, 8);
    const g = fisherBeta({ a: 2, b: 5 });
    expect(g[0][0] * g[1][1] - g[0][1] * g[1][0]).toBeGreaterThan(0);
  });
  it("is symmetric, zero on itself and obeys the triangle inequality", () => {
    const p = { mu: 0, sigma: 1 }, q = { mu: 2, sigma: 0.5 }, r = { mu: -1, sigma: 3 };
    expect(fisherRaoGaussian(p, q)).toBeCloseTo(fisherRaoGaussian(q, p), 12);
    expect(fisherRaoGaussian(p, p)).toBe(0);
    expect(fisherRaoGaussian(p, r)).toBeLessThanOrEqual(fisherRaoGaussian(p, q) + fisherRaoGaussian(q, r));
    const x = { a: 2, b: 8 }, y = { a: 5, b: 5 };
    expect(fisherRaoBeta(x, y)).toBe(fisherRaoBeta(y, x));
    expect(fisherRaoBeta(x, x)).toBe(0);
  });
  it("agrees with the local metric for a small Beta move", () => {
    const g = fisherBeta({ a: 3, b: 4 });
    expect(fisherRaoBeta({ a: 3, b: 4 }, { a: 3.001, b: 4 })).toBeCloseTo(0.001 * Math.sqrt(g[0][0]), 6);
  });
  it("steps toward the data", () => {
    expect(naturalStepGaussian({ mu: 0, sigma: 1 }, [1]).mu).toBeCloseTo(0.2, 12);
    const t = naturalStepBeta({ a: 2, b: 2 }, [0.9, 0.85]);
    expect(t.a / (t.a + t.b)).toBeGreaterThan(0.5);
  });
});

describe("persistent homology", () => {
  const square = [[0, 0], [1, 0], [1, 1], [0, 1]];
  it("has the boundary of every triangle's boundary zero over Z2", () => {
    const r = rng(3);
    const { edges, triangles } = rips(Array.from({ length: 8 }, () => [r(), r(), r()]));
    for (const t of triangles) expect(boundary1(edges, t.edges)).toEqual([]);
    expect(addZ2([1, 3, 5], [3, 4])).toEqual([1, 4, 5]);
  });
  it("finds the one loop of a square", () => {
    const { h0, h1 } = persistence(square);
    expect(h0.filter((p) => p.death === Infinity)).toHaveLength(1);
    expect(h1).toHaveLength(1);
    expect(h1[0].birth).toBeCloseTo(1, 12);
    expect(h1[0].death).toBeCloseTo(Math.SQRT2, 12);
    expect(landscape(h1, (1 + Math.SQRT2) / 2)).toBeCloseTo((Math.SQRT2 - 1) / 2, 12);
    expect(persistence([[0], [1], [2]]).h1).toEqual([]);
  });
  it("measures bottleneck distance", () => {
    const a = [{ birth: 1, death: 3 }];
    expect(bottleneck(a, a)).toBe(0);
    expect(bottleneck(a, [])).toBe(1);
    expect(bottleneck(a, [{ birth: 1, death: 3.5 }])).toBeCloseTo(0.5, 12);
  });
  it("flags bills split under an approval limit, and only then", () => {
    const b = (date: string, amount: number) => ({ date, amount, taxRatio: 0.2 });
    const focus = b("2026-11-05", 480);
    expect(splitBelowLimit([b("2026-11-01", 490), focus], 500, focus)?.total).toBe(970);
    expect(splitBelowLimit([b("2026-09-01", 490), focus], 500, focus)).toBeNull();
  });
});

describe("on saved records", () => {
  it("runs every diagnostic on the sample data with finite, repeatable results", () => {
    const s = createSeedState();
    for (const inv of s.invoices.filter((i) => !i.isCredit)) {
      const run = () => ({ d: drift(inv, s.invoices)?.distance, w: wealth(inv, s.invoices).last.wealth, g: geometry(inv, s.invoices)?.distance, h: ledgerShape(inv, s)?.hodge.loopShare, t: topology(inv, s.invoices, 500).shape?.longest, o: stopping(inv, s, [], "2026-12-05")?.solution?.worth });
      const out = run();
      for (const v of Object.values(out)) if (v !== undefined) expect(Number.isFinite(v)).toBe(true);
      expect(run()).toEqual(out);
    }
  });
});
