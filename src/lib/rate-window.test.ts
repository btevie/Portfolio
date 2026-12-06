import { describe, expect, it } from "vitest";
import { makeLimiter } from "./rate-window";

describe("makeLimiter", () => {
  it("allows up to the limit, then refuses with a retry time, then resets", () => {
    let t = 1000;
    const hit = makeLimiter(2, 10_000, () => t);
    expect(hit().ok).toBe(true);
    expect(hit().ok).toBe(true);
    expect(hit()).toEqual({ ok: false, retryAfter: 10 });
    t += 10_000;
    expect(hit().ok).toBe(true);
  });
});
