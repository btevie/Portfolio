import { describe, expect, it } from "vitest";
import { blendedPct, encouragement, stepProgress } from "./progress";

describe("goal-gradient progress", () => {
  it("counts only finished steps and clamps", () => {
    expect(stepProgress(1, 4)).toEqual({ done: 1, total: 4, pct: 25 });
    expect(stepProgress(9, 3).pct).toBe(100);
    expect(stepProgress(-2, 3).pct).toBe(0);
    expect(stepProgress(1, 0).total).toBe(1);
  });
  it("a received document is step 1 of 4, so a started pipeline never reads 0%", () => {
    expect(blendedPct(1, 4, 0)).toBe(25);
    expect(blendedPct(1, 4, 0.04)).toBeGreaterThanOrEqual(25);
    expect(blendedPct(1, 4, 1)).toBe(50);
    expect(blendedPct(4, 4, 1)).toBe(100);
    expect(blendedPct(1, 4, Number.NaN)).toBe(25);
  });
  it("cheers honestly", () => {
    expect(encouragement(0, 3).text).toBe("Ready when you are.");
    expect(encouragement(1, 4).text).toContain("3 to go");
    expect(encouragement(2, 3).text).toContain("One step");
    expect(encouragement(3, 3).mood).toBe("win");
  });
});
