import { describe, expect, it } from "vitest";
import { brierScore, calibration, MIN_RELIABLE, readout, type Resolved } from "./calibration";

const set = (p: number, yes: number, n: number): Resolved[] => Array.from({ length: n }, (_, i) => ({ p, happened: i < yes }));

describe("level 21: calibration", () => {
  it("scores by hand-checked figures", () => {
    expect(brierScore([{ p: 1, happened: true }, { p: 0, happened: false }])).toBe(0);
    expect(brierScore(set(0.5, 5, 10))).toBe(0.25);
    expect(brierScore([])).toBeNull();
  });
  it("shows no skill or gap for a base-rate forecaster, and skill for one who separates", () => {
    const flat = calibration(set(0.3, 6, 20))!;
    expect(flat.skill).toBeCloseTo(0, 12);
    expect(flat.error).toBeCloseTo(0, 12);
    const sharp = calibration([...set(0.9, 18, 20), ...set(0.1, 2, 20)])!;
    expect(sharp.brier).toBeCloseTo(0.09, 12);
    expect(sharp.skill).toBeCloseTo(0.64, 12);
  });
  it("has nothing to say on a short or one-sided record", () => {
    expect(calibration(set(0.5, 1, MIN_RELIABLE - 1))).toBeNull();
    expect(calibration(set(0.5, 20, 20))!.skill).toBeNull();
  });
  it("suppresses the number below the floor", () => {
    expect(readout(0.8, MIN_RELIABLE - 1)).toEqual({ state: "INSUFFICIENT_DATA", n: 19, need: 20 });
    expect(readout(0.8, MIN_RELIABLE).state).toBe("OK");
    expect(readout(NaN, 500).state).toBe("INSUFFICIENT_DATA");
    expect(readout(1.2, 500).state).toBe("INSUFFICIENT_DATA");
  });
});
