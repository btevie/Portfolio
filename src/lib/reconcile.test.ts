import { describe, expect, it } from "vitest";
import { createSeedState } from "./data/seed";
import { auditAll, recoveryStats, stakeSplit } from "./data/selectors";
import { caseAging, nextAction } from "./recovery";
import type { RecoveryRecord } from "./types";

const rec: RecoveryRecord = { id: "r", vendorId: "v", vendorName: "V", title: "T", amount: "26.64", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-12-05", updatedAt: "2026-12-05",
  followUpDate: "2026-08-14", events: [{ id: "e", kind: "disputed", text: "Called", date: "2026-08-07", at: "2026-12-05T10:00:00.000Z" }] };

describe("reconciliation", () => {
  it("a backdated contact never leaves a case younger than its silence or its overdue days", () => {
    const a = caseAging(rec, "2026-12-05"), late = nextAction(rec, "2026-12-05")!.overdueDays;
    expect(a).toMatchObject({ since: "2026-08-07", daysOpen: 120, daysQuiet: 120, contacted: true });
    expect(late).toBe(113);
  });
  it("a past follow-up date with no contact also moves the start back", () => {
    const a = caseAging({ ...rec, events: [], followUpDate: "2026-11-18" }, "2026-12-05");
    expect(a).toMatchObject({ daysOpen: 17, daysQuiet: 17, contacted: false });
  });
  it("stake parts and potential-savings stages add up to the cent", () => {
    const state = createSeedState(), parts = stakeSplit(state, auditAll(state));
    expect(parts.length).toBeGreaterThan(0);
    for (const t of parts) {
      expect(t.disputed.plus(t.drafted).plus(t.noCase).toFixed(2)).toBe(t.total.toFixed(2));
      for (const v of [t.disputed, t.drafted, t.noCase]) expect(v.gte(0)).toBe(true);
    }
    const s = recoveryStats(state.recovery, "EUR");
    expect(s.notRaised.plus(s.disputed).plus(s.promisedOutstanding).toFixed(2)).toBe(s.potential.toFixed(2));
  });
});
