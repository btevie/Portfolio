import { describe, expect, it } from "vitest";
import { isSlow, median } from "./low-power";

const frames = (gap: number, n = 40) => Array.from({ length: n }, () => gap);
describe("low power detection", () => {
  it("reads 60 and 120 fps as normal and 30 fps as slow", () => {
    expect(isSlow(frames(16.7))).toBe(false);
    expect(isSlow(frames(8.3))).toBe(false);
    expect(isSlow(frames(33.4))).toBe(true);
  });
  it("is not fooled by a few long frames, or by too few frames", () => {
    expect(isSlow([...frames(16.7, 36), 120, 90, 200, 150])).toBe(false);
    expect(isSlow(frames(33, 5))).toBe(false);
    expect(isSlow([])).toBe(false);
  });
  it("takes the middle value", () => { expect(median([3, 1, 2])).toBe(2); expect(median([1, 2, 3, 4])).toBe(2.5); expect(median([])).toBe(0); });
});
