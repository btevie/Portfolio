import { describe, expect, it, vi, beforeEach } from "vitest";
import { HAPTIC_PATTERNS, HAPTIC_TIERS, TICK_PLAN, hapticFromClick, triggerHaptic } from "./haptics";

describe("haptics", () => {
  const vibrate = vi.fn();
  beforeEach(() => {
    vibrate.mockClear();
    vi.stubGlobal("window", {}); vi.stubGlobal("navigator", { vibrate });
    vi.stubGlobal("document", { documentElement: { dataset: {} }, hidden: false });
  });
  it("has a distinct pattern per tier, light shorter than medium shorter than heavy", () => {
    expect(new Set(HAPTIC_TIERS.map((t) => JSON.stringify(HAPTIC_PATTERNS[t]))).size).toBe(5);
    expect(HAPTIC_PATTERNS.light as number).toBeLessThan(HAPTIC_PATTERNS.medium as number);
    expect(HAPTIC_PATTERNS.medium as number).toBeLessThan(HAPTIC_PATTERNS.heavy as number);
  });
  it("vibrates with the tier's pattern", () => { triggerHaptic("success"); expect(vibrate).toHaveBeenCalledWith(HAPTIC_PATTERNS.success); });
  it("is silent under Calm", () => { (document.documentElement.dataset as Record<string, string>).calm = "1"; triggerHaptic("heavy"); expect(vibrate).not.toHaveBeenCalled(); });
  it("ticks stay within 3-5 ms", () => { for (const t of HAPTIC_TIERS) for (const k of TICK_PLAN[t]) { expect(k.ms).toBeGreaterThanOrEqual(3); expect(k.ms).toBeLessThanOrEqual(5); } });
  it("ignores clicks with no or invalid data-haptic", () => { hapticFromClick(null); expect(vibrate).not.toHaveBeenCalled(); });
});
