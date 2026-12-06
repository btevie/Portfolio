import { describe, expect, it } from "vitest";
import { createSeedState } from "@/lib/data/seed";
import { seededRng } from "@/lib/quant/extreme/core";
import { conformalBand, kernelShift, lineLeakage, pathShape, sensitivity, stressBound } from "./index";
import { greeks, riskModel, variables, type RiskInput } from "./pathGreeks";
import { chen, leadLag, levyArea, logSignature, signature, signatureMmd } from "./pathSignatures";
import { eigenvalues, mmdTest } from "./rkhsMmd";
import { inConvexOrder, leakage, martingaleBridge } from "./schrodingerBridge";
import { switchingConformal } from "./switchingConformal";
import { hinge, worstCase, type Loss } from "./wassersteinDro";

const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
const close = (a: number[], b: number[], d = 9) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], d));
const rng = seededRng("frontier2");
const walk = (n: number, d: number) => Array.from({ length: n }, () => Array.from({ length: d }, () => rng() * 2 - 1));

describe("signatures", () => {
  const path = walk(9, 4);
  it("satisfies Chen's identity at every split", () => {
    const whole = signature(path);
    for (let k = 1; k < path.length - 1; k++) {
      const joined = chen(signature(path.slice(0, k + 1)), signature(path.slice(k)));
      close(joined.s1, whole.s1); close(joined.s2, whole.s2); close(joined.s3, whole.s3);
    }
  });
  it("has an antisymmetric Lévy area equal to the second log-signature level", () => {
    const s = signature(path), A = levyArea(s), log = logSignature(s);
    A.forEach((row, i) => row.forEach((v, j) => { expect(v + A[j][i]).toBeCloseTo(0, 12); expect(log.s2[i * 4 + j]).toBeCloseTo(v, 9); }));
  });
  it("collapses a straight line to a pure level-1 log-signature", () => {
    const log = logSignature(signature([[0, 0], [1, 2], [2, 4]]));
    close([...log.s2, ...log.s3], Array(12).fill(0));
  });
  it("signs lead and lag, and gives zero distance to itself", () => {
    expect(leadLag([0, 1, 1], [0, 0, 1])).toBeCloseTo(1, 12);
    expect(leadLag([0, 0, 1], [0, 1, 1])).toBeCloseTo(-1, 12);
    expect(leadLag([1, 1], [0, 1])).toBeNull();
    expect(signatureMmd([signature(path)], [signature(path)])).toBeCloseTo(0, 6);
  });
});

describe("switching conformal", () => {
  const noise = () => (rng() - 0.5) * 0.05;
  const values = Array.from({ length: 3000 }, (_, i) => (i % 1000 < 500 ? 4 : 5) + noise());
  const alpha = 0.2, gamma = 0.05, run = switchingConformal(values, { alpha, gamma });
  it("keeps each regime's miscoverage within the ACI bound", () => {
    const seen = new Map<number, number[]>();
    run.steps.slice(1).forEach((s) => seen.set(s.regime, [...(seen.get(s.regime) ?? []), s.miss ? 1 : 0]));
    for (const misses of seen.values()) expect(Math.abs(sum(misses) / misses.length - alpha)).toBeLessThanOrEqual((Math.max(alpha, 1 - alpha) + gamma) / (gamma * misses.length) + 1e-9);
    expect(Math.abs(sum(run.steps.map((s) => +s.miss)) / values.length - alpha)).toBeLessThan(0.03);
  });
  it("recentres within two bills of a tariff change", () => {
    const s = run.steps[502];
    expect((s.lo + s.hi) / 2).toBeCloseTo(5, 1);
    expect(run.alphas.length).toBeLessThan(10);
  });
  it("is causal", () => {
    expect(switchingConformal(values.slice(0, 100), { alpha, gamma }).steps).toEqual(run.steps.slice(0, 100));
  });
});

describe("Wasserstein DRO", () => {
  const sample = [80, 95, 100, 105, 140];
  const bumpy: Loss = { value: (x) => Math.max(0, Math.min(x - 110, 20)) + Math.max(0, x - 180) * 3, kinks: [110, 130, 180], lo: 0, hi: 250 };
  it("closes the duality gap, spends within budget and grows with the radius", () => {
    for (const loss of [hinge(100, 280), bumpy]) {
      let last = -1;
      for (const eps of [0, 0.5, 2, 10, 40, 500]) {
        const r = worstCase(sample, loss, eps);
        expect(r.primal).toBeCloseTo(r.worst, 8);
        expect(r.worst).toBeGreaterThanOrEqual(Math.max(last, r.empirical) - 1e-9);
        expect(sum(r.scenario.map((m) => m.mass * Math.abs(m.to - m.from)))).toBeLessThanOrEqual(eps + 1e-9);
        last = r.worst;
      }
    }
  });
  it("equals empirical plus epsilon for a hinge with room to move", () => {
    const r = worstCase(sample, hinge(100, 1000), 3);
    expect(r.worst).toBeCloseTo(r.empirical + 3, 9);
  });
});

describe("Schrödinger bridge", () => {
  it("meets both marginals and the martingale constraint", () => {
    const x = [0.4, 0.5, 0.6], y = [0.1, 0.45, 0.55, 0.9], w = [1 / 3, 1 / 3, 1 / 3], v = [0.2, 0.3, 0.3, 0.2];
    const b = martingaleBridge(x, w, y, v);
    expect(b.converged).toBe(true);
    b.plan.forEach((row, i) => { expect(sum(row)).toBeCloseTo(w[i], 8); expect(sum(row.map((p, j) => p * y[j]))).toBeCloseTo(w[i] * x[i], 6); });
    v.forEach((m, j) => expect(sum(b.plan.map((r) => r[j]))).toBeCloseTo(m, 6));
  });
  it("attributes exactly the difference in totals", () => {
    const l = leakage([40, 50, 60], [10, 60, 115])!;
    expect(l.total).toBeCloseTo(35, 9);
    expect(sum(l.flows.map((f) => f.drift))).toBeCloseTo(35, 6);
    expect(l.bridge?.converged).toBe(true);
    expect(leakage([10, 20], [20, 10])!.total).toBe(0);
    expect(leakage([10, 90], [50, 50])!.bridge).toBeNull(); // less spread out: no martingale exists
    expect(inConvexOrder([1, 1], [0, 2])).toBe(true);
  });
});

describe("kernel MMD", () => {
  const a = walk(12, 2), b = walk(12, 2).map((p) => p.map((v) => v + 4));
  it("is never negative as a V-statistic, symmetric and order-free", () => {
    for (let k = 0; k < 20; k++) expect(mmdTest(walk(5, 2), walk(7, 2), { draws: 20 })!.biased).toBeGreaterThanOrEqual(0);
    const t = mmdTest(a, b)!;
    expect(mmdTest(b, a)!.unbiased).toBeCloseTo(t.unbiased, 12);
    expect(mmdTest([...a].reverse(), b)!.unbiased).toBeCloseTo(t.unbiased, 12);
  });
  it("separates shifted samples but not identical ones", () => {
    expect(mmdTest(a, b)!.p).toBeLessThan(0.05);
    const same = mmdTest(a, a)!;
    expect(same.biased).toBeCloseTo(0, 12);
    expect(same.p).toBeGreaterThan(0.5);
    expect(mmdTest(a, b)).toEqual(mmdTest(a, b));
  });
  it("finds eigenvalues", () => close(eigenvalues([[2, 1], [1, 2]]), [3, 1]));
});

describe("greeks", () => {
  const input: RiskInput = { billed: 120, usual: 119, taxRate: 0.09, usualTaxRate: 0.09, winProb: 0.55, halfLifeDays: 180, delayDays: 10 };
  it("matches central differences to second order", () => {
    const at = [1, 1, input.taxRate, input.delayDays], h = 1e-4;
    for (const key of ["risk", "recovery"] as const) {
      const f = (d: [number, number][]) => { const x = [...at]; d.forEach(([i, s]) => (x[i] += s)); return riskModel(input, variables(x))[key].v; };
      const exact = greeks(input)[key];
      for (let i = 0; i < 4; i++) {
        expect(exact.g[i]).toBeCloseTo((f([[i, h]]) - f([[i, -h]])) / (2 * h), 3);
        for (let j = 0; j < 4; j++) {
          const fd = (f([[i, h], [j, h]]) - f([[i, h], [j, -h]]) - f([[i, -h], [j, h]]) + f([[i, -h], [j, -h]])) / (4 * h * h);
          expect(Math.abs(exact.H[i][j] - fd)).toBeLessThan(1e-2 * Math.max(1, Math.abs(fd)));
        }
      }
    }
  });
});

describe("adapters", () => {
  it("run on every seed bill without changing state, deterministically", () => {
    const state = createSeedState(), before = JSON.stringify(state);
    const all = () => state.invoices.map((i) => [pathShape(i, state.invoices), conformalBand(i, state.invoices), stressBound(i, state.invoices), lineLeakage(i, state.invoices), kernelShift(i, state), sensitivity(i, state.invoices)]);
    // JSON turns NaN and Infinity into null, so numbers are checked on the raw results first.
    const numbers = (v: unknown): number[] => (typeof v === "number" ? [v] : Array.isArray(v) ? v.flatMap(numbers) : v && typeof v === "object" ? Object.values(v).flatMap(numbers) : []);
    expect(numbers(all()).every(Number.isFinite)).toBe(true);
    const first = JSON.stringify(all());
    expect(JSON.stringify(all())).toBe(first);
    expect(first).not.toContain("NaN");
    expect(JSON.stringify(state)).toBe(before);
  });
});
