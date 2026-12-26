import { describe, expect, it } from "vitest";
import { disputeStats } from "./dispute-analytics";
import { expectedBills } from "./expected-bills";
import { createSeedState } from "./data/seed";

describe("signals behind the smart hints", () => {
  it("expected-bills never throws on the seed data and only reports late vendors", () => {
    const s = createSeedState();
    const late = expectedBills(s.invoices, "2030-01-01");
    for (const b of late) expect(["overdue", "due_before_close"]).toContain(b.state);
  });
  it("dispute outcome stats are per currency with a yield between 0 and 1 or null", () => {
    const s = createSeedState();
    for (const st of disputeStats(s.recovery, "2026-12-22")) for (const o of st.byType) if (o.yield !== null) { expect(o.yield).toBeGreaterThanOrEqual(0); expect(o.yield).toBeLessThanOrEqual(1.0001); }
  });
});
