import { describe, expect, it } from "vitest";
import { benjaminiHochberg, bootstrapCI, levelShift, median, normCdf, predictionInterval, rng, seedOf, shrink, twoSidedP, wilson } from "./stats-core";

describe("stats core", () => {
  it("is deterministic for a given seed and differs between seeds", () => {
    const a = rng(7), b = rng(7), c = rng(8);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(rng(7)()).not.toBe(c());
    expect(seedOf("vendor-1")).toBe(seedOf("vendor-1"));
    expect(seedOf("vendor-1")).not.toBe(seedOf("vendor-2"));
  });
  it("normal CDF matches known values", () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 6);
    expect(normCdf(1.96)).toBeCloseTo(0.975, 4);
    expect(twoSidedP(1.96)).toBeCloseTo(0.05, 3);
  });
  it("bootstrap interval brackets the median, is repeatable, and refuses tiny samples", () => {
    const x = [100, 102, 99, 101, 100, 103, 98, 100];
    const ci = bootstrapCI(x, median, { seed: 3 })!;
    expect(ci.lo).toBeLessThanOrEqual(median(x)); expect(ci.hi).toBeGreaterThanOrEqual(median(x));
    expect(bootstrapCI(x, median, { seed: 3 })).toEqual(ci);
    expect(bootstrapCI([100, 101, 102])).toBeNull();
  });
  it("Wilson interval is sane at the edges", () => {
    const zero = wilson(0, 10), all = wilson(10, 10), none = wilson(0, 0);
    expect(zero.lo).toBe(0); expect(zero.hi).toBeGreaterThan(0.1);
    expect(all.hi).toBe(1); expect(all.lo).toBeLessThan(0.9);
    expect(none).toMatchObject({ lo: 0, hi: 1 });
    const mid = wilson(50, 100); expect(mid.lo).toBeLessThan(0.5); expect(mid.hi).toBeGreaterThan(0.5);
  });
  it("Benjamini-Hochberg: monotone, bounded, and keeps true signals", () => {
    const q = benjaminiHochberg([0.001, 0.8, 0.03, 0.5, 0.0004]);
    expect(q.every((v) => v >= 0 && v <= 1)).toBe(true);
    expect(q[0]).toBeLessThan(0.05); expect(q[4]).toBeLessThan(0.05); expect(q[1]).toBeGreaterThan(0.5);
    // q-values are never below their own p-values
    [0.001, 0.8, 0.03, 0.5, 0.0004].forEach((p, i) => expect(q[i]).toBeGreaterThanOrEqual(p));
    expect(benjaminiHochberg([])).toEqual([]);
    expect(benjaminiHochberg([0.04])).toEqual([0.04]);
  });
  it("control: most of a pile of pure-noise p-values are not discoveries", () => {
    const r = rng(11), p = Array.from({ length: 200 }, () => r());
    expect(benjaminiHochberg(p).filter((v) => v < 0.05).length).toBeLessThanOrEqual(2);
  });
  it("shrinkage leans on the category with few bills and on the vendor with many", () => {
    expect(shrink([], 0.02).mean).toBe(0.02);
    expect(shrink([0.1], 0).mean).toBeLessThan(0.03);
    expect(shrink(Array(40).fill(0.1), 0).mean).toBeGreaterThan(0.085);
  });
  it("prediction interval widens with a noisy vendor and is null on a short history", () => {
    expect(predictionInterval([100, 101, 102])).toBeNull();
    const calm = predictionInterval([100, 101, 100, 101, 100, 101])!, noisy = predictionInterval([100, 130, 90, 125, 95, 120])!;
    expect(noisy.hi / noisy.lo).toBeGreaterThan(calm.hi / calm.lo);
    expect(calm.lo).toBeLessThan(calm.point); expect(calm.hi).toBeGreaterThan(calm.point);
  });
  it("finds a real step and does not find one in noise", () => {
    const step = [100, 101, 100, 99, 100, 130, 131, 129, 130, 131];
    const s = levelShift(step)!;
    expect(s.at).toBe(5); expect(s.shift).toBeGreaterThan(0.2); expect(s.p).toBeLessThan(0.05);
    const r = rng(5), noise = Array.from({ length: 12 }, () => 100 * (1 + (r() - 0.5) * 0.04));
    expect(levelShift(noise)!.p).toBeGreaterThan(0.05);
    expect(levelShift([1, 2, 3])).toBeNull();
    expect(levelShift(step)).toEqual(levelShift(step));
  });
});
