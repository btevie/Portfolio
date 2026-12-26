import { describe, expect, it } from "vitest";
import { BLIP_MS, SHORT_MS, STALE_MS, classifyAway, dayChanged, trackWork, workInFlight } from "./app-lifecycle";

describe("app lifecycle", () => {
  it("sorts how long the app was away", () => {
    expect(classifyAway(0)).toBe("blip");
    expect(classifyAway(BLIP_MS - 1)).toBe("blip");
    expect(classifyAway(BLIP_MS)).toBe("short");
    expect(classifyAway(SHORT_MS)).toBe("long");
    expect(classifyAway(3 * 24 * 3_600_000)).toBe("stale");
    expect(classifyAway(STALE_MS)).toBe("stale");
  });
  it("sees a new calendar day, and not the same day", () => {
    const evening = new Date(2026, 11, 22, 21, 0).getTime();
    expect(dayChanged(evening, new Date(2026, 11, 22, 23, 59).getTime())).toBe(false);
    expect(dayChanged(evening, new Date(2026, 11, 23, 0, 1).getTime())).toBe(true);
    expect(dayChanged(evening, new Date(2027, 11, 22, 21, 0).getTime())).toBe(true);
  });
  it("counts work in flight and releases each piece once", () => {
    const a = trackWork(), b = trackWork();
    expect(workInFlight()).toBe(2);
    a(); a();
    expect(workInFlight()).toBe(1);
    b();
    expect(workInFlight()).toBe(0);
  });
});
