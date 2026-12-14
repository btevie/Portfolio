import { describe, expect, it } from "vitest";
import { cancelStake, disputeStake, payeeStake, PRESSURE_WORDS } from "./stakes";
import { allSubs, EMPTY_STORE } from "./subs/engine";
import type { Invoice } from "./types";

const inv = (id: string, date: string, total: string): Invoice => ({ id, vendorId: "v1", vendorName: "Streamly", currency: "EUR", date, total, createdAt: Number(id), lineItems: [] } as unknown as Invoice);
const bills = [inv("1", "2026-09-05", "9.99"), inv("2", "2026-10-05", "9.99"), inv("3", "2026-11-05", "9.99")];
const sub = (mark: "cancel" | "keep" | undefined, asOf: string) =>
  allSubs(bills, [], { manual: [], marks: mark ? { "v1|EUR": mark } : {}, since: {}, notice: {} }, asOf)[0];

describe("stakes", () => {
  it("shows no cancel stake unless the person marked the plan to cancel", () => {
    expect(cancelStake(sub(undefined, "2026-11-20"), "2026-11-20")).toBeNull();
    expect(cancelStake(sub("keep", "2026-11-20"), "2026-11-20")).toBeNull();
  });
  it("states the real cutoff, charge and date before it passes", () => {
    const s = sub("cancel", "2026-11-20");
    const k = cancelStake(s, "2026-11-20")!;
    expect(k.cents).toBe(999);
    expect(k.date).toBe(s.cutoffDate);
    expect(k.text).toContain(s.nextDate);
    expect(k.text).toContain("€9.99");
    expect(k.option).toMatch(/keep the plan/i);
  });
  it("says plainly when the notice date has passed and offers what is left", () => {
    const s = sub("cancel", "2026-12-04");
    const k = cancelStake(s, "2026-12-04")!;
    expect(k.kind).toBe("cancel-missed");
    expect(k.option).toMatch(/still ask/i);
  });
  it("prices a payee mismatch in whole cents and stays silent without one", () => {
    expect(payeeStake(123456, "EUR", 0)).toBeNull();
    const p = payeeStake(123456, "EUR", 2)!;
    expect(p.cents).toBe(123456);
    expect(p.tone).toBe("bad");
    expect(p.text).toContain("2 details that differ");
  });
  it("uses the real dispute window and never invents one", () => {
    expect(disputeStake("2026-10-15", 0, "EUR", "carrier-60", "2026-12-06")).toBeNull();
    const open = disputeStake("2026-10-15", 4500, "EUR", "carrier-60", "2026-12-06")!;
    expect(open.kind).toBe("dispute-open");
    expect(open.date).toBe("2026-12-14");
    expect(open.text).toContain("8 days left");
    const shut = disputeStake("2026-01-15", 4500, "EUR", "carrier-60", "2026-12-06")!;
    expect(shut.kind).toBe("dispute-closed");
    expect(shut.option).toMatch(/still ask/i);
  });
  it("keeps every text free of pressure language", () => {
    const all = [cancelStake(sub("cancel", "2026-11-20"), "2026-11-20"), cancelStake(sub("cancel", "2026-12-04"), "2026-12-04"), payeeStake(5000, "EUR", 1),
      disputeStake("2026-10-15", 4500, "EUR", "carrier-60", "2026-12-06"), disputeStake("2026-01-15", 4500, "EUR", "carrier-60", "2026-12-06")];
    for (const k of all) { expect(k).not.toBeNull(); expect(`${k!.text} ${k!.option}`).not.toMatch(PRESSURE_WORDS); }
  });
});
