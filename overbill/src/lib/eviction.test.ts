import { describe, expect, it } from "vitest";
import { looksCleared } from "./eviction";

describe("browser cleared the saved data", () => {
  it("is only claimed when the flag survived and everything else is gone", () => {
    expect(looksCleared(true, false, false)).toBe(true);
    expect(looksCleared(false, false, false)).toBe(false); // new browser
    expect(looksCleared(true, true, true)).toBe(false);
    expect(looksCleared(true, false, true)).toBe(false); // person reset on purpose: the stamp stays
  });
});
