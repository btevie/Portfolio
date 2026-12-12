import { describe, expect, it } from "vitest";
import { moneyStrip } from "./money-strip";
import { createSeedState } from "./data/seed";
import { auditAll, recoveryStats, stakeSplit } from "./data/selectors";

describe("moneyStrip", () => {
  const state = createSeedState(), audits = auditAll(state), s = moneyStrip(state, audits);
  const split = stakeSplit(state, audits)[0], rec = recoveryStats(state.recovery, "EUR");

  it("matches the not-disputed-yet figure on Bills", () => {
    expect(s.flagged.toFixed(2)).toBe(split.total.minus(split.disputed).toFixed(2));
  });
  it("matches the money-back figure on Disputes", () => {
    expect(s.saved.toFixed(2)).toBe(rec.recovered.toFixed(2));
  });
  it("counts sent and promised cases as in dispute, and drafts as not", () => {
    expect(s.disputed.toFixed(2)).toBe(rec.potential.minus(rec.notRaised).toFixed(2));
  });
  it("leaves the sample out once there is a bill of your own", () => {
    const own = { ...state, invoices: [...state.invoices, { ...state.invoices.find((i) => !i.isCredit)!, id: "mine", vendorId: "v-mine", number: "MINE-1", source: "upload" as const }] };
    const t = moneyStrip(own, auditAll(own));
    expect(t.saved.toFixed(2)).toBe("0.00");
    expect(t.disputed.toFixed(2)).toBe("0.00");
  });
});
