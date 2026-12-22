import { describe, expect, it } from "vitest";
import { allFinite, describeSample, guardResult, neumaierSum, welford, zScore } from "./stable";

describe("level 19: compensated sums", () => {
  it("keeps what a plain sum loses", () => {
    expect([1, 1e100, 1, -1e100].reduce((a, b) => a + b, 0)).toBe(0);
    expect(neumaierSum([1, 1e100, 1, -1e100])).toBe(2);
    expect(neumaierSum(Array(10).fill(0.1))).toBe(1);
  });
  it("is exact on whole cents and passes non-finite input through", () => {
    expect(neumaierSum([123456789, -23, 1])).toBe(123456767);
    expect(neumaierSum([1, Infinity])).toBe(Infinity);
    expect(neumaierSum([])).toBe(0);
  });
  it("finds a small spread on top of a large level", () => {
    const x = [1e9 + 4, 1e9 + 7, 1e9 + 13, 1e9 + 16];
    expect(welford(x).m2 / 3).toBeCloseTo(30, 6);
  });
});

describe("level 19: guard states", () => {
  it("names why there is no figure", () => {
    expect(describeSample([5])).toEqual({ state: "INSUFFICIENT_DATA", n: 1 });
    expect(describeSample([1, NaN, 3]).state).toBe("INSUFFICIENT_DATA");
    expect(describeSample([0.1, 0.1, 0.1]).state).toBe("DEGENERATE_VARIANCE");
    expect(zScore(12, [10, 10, 10]).state).toBe("DEGENERATE_VARIANCE");
    expect(zScore(12, [9, 10, 11])).toEqual({ state: "OK", value: 2 });
    expect(zScore(Infinity, [9, 10, 11]).state).toBe("INSUFFICIENT_DATA");
  });
  it("stops a NaN buried in a result", () => {
    expect(guardResult({ a: [{ b: NaN }] }, 4).state).toBe("INSUFFICIENT_DATA");
    expect(guardResult(null, 0).state).toBe("INSUFFICIENT_DATA");
    expect(allFinite({ death: Infinity }, new Set(["death"]))).toBe(true);
    expect(allFinite({ death: -Infinity }, new Set(["death"]))).toBe(false);
  });
});
