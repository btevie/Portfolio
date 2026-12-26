import { describe, expect, it } from "vitest";
import { addMonths, expectedBills, inferCadence, missingBeforeClose, nextExpected } from "./cadence";
import { bill, stateWith } from "./fixtures";

const monthly = (dates: string[], over = {}) => dates.map((d, i) => bill({ id: `m${i}`, number: `INV-${i}`, date: d, total: String(100 + i), ...over }));
const vendors = stateWith([]).vendors;

describe("inferCadence", () => {
  it("reads the common rhythms", () => {
    expect(inferCadence(["2026-08-05", "2026-09-05", "2026-10-05", "2026-11-05"])).toMatchObject({ cadence: "monthly", dayOfMonth: 5 });
    expect(inferCadence(["2026-01-03", "2026-01-10", "2026-01-17", "2026-01-24"])?.cadence).toBe("weekly");
    expect(inferCadence(["2026-01-03", "2026-01-17", "2026-01-31", "2026-02-14"])?.cadence).toBe("biweekly");
    expect(inferCadence(["2026-01-15", "2026-04-15", "2026-07-15", "2026-10-15"])?.cadence).toBe("quarterly");
    expect(inferCadence(["2025-01-10", "2025-07-10", "2026-01-10"])?.cadence).toBe("semiannual");
    expect(inferCadence(["2023-03-01", "2024-03-01", "2025-03-01", "2026-03-01"])?.cadence).toBe("annual");
  });
  it("copes with the real-world wobble of month lengths and weekends", () => {
    expect(inferCadence(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-29"])?.cadence).toBe("monthly");
  });
  it("needs three bills and agreeing gaps", () => {
    expect(inferCadence(["2026-01-01", "2026-02-01"])).toBeNull();
    expect(inferCadence(["2026-01-01", "2026-01-20", "2026-04-02", "2026-04-09"])).toBeNull();
    expect(inferCadence(["2026-01-01", "2026-01-01", "2026-02-01"])).toBeNull();
    expect(inferCadence(["nope", "2026-01-01", "2026-02-01"])).toBeNull();
  });
  it("ignores one skipped cycle instead of losing the rhythm", () => {
    const f = inferCadence(["2026-01-05", "2026-02-05", "2026-03-05", "2026-05-05", "2026-06-05", "2026-07-05"]);
    expect(f).toMatchObject({ cadence: "monthly", skipped: 1, fit: 4, of: 4 });
  });
});

describe("calendar arithmetic", () => {
  it("adds months and keeps the usual day, clamped to a short month", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-01-31", 1, 31)).toBe("2026-02-28");
    expect(addMonths("2026-02-28", 1, 31)).toBe("2026-03-31");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
    expect(addMonths("2026-12-10", 12)).toBe("2027-12-10");
    expect(addMonths("2024-02-29", 12)).toBe("2025-02-28");
  });
  it("the next expected date follows the rhythm", () => {
    const f = inferCadence(["2026-08-31", "2026-09-30", "2026-10-31"])!;
    expect(nextExpected("2026-10-31", f)).toBe("2026-11-30");
    expect(nextExpected("2026-01-24", inferCadence(["2026-01-10", "2026-01-17", "2026-01-24"])!)).toBe("2026-01-31");
  });
});

describe("expected bills", () => {
  const inv = monthly(["2026-08-05", "2026-09-05", "2026-10-05"]);
  it("flags a monthly bill that is overdue past its grace", () => {
    const r = expectedBills(inv, vendors, "2026-11-20");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ cadence: "monthly", expectedOn: "2026-11-05", daysLate: 15, typicalAmount: "101.00", lastNumber: "INV-2", confidence: "medium" });
    expect(r[0].basis).toMatch(/every month/);
    expect(expectedBills(monthly(["2026-07-05", "2026-08-05", "2026-09-05", "2026-10-05"]), vendors, "2026-11-20")[0].confidence).toBe("high");
  });
  it("does not flag one still inside its grace period, or one that has arrived", () => {
    expect(expectedBills(inv, vendors, "2026-11-08")).toEqual([]);
    expect(expectedBills([...inv, ...monthly(["2026-11-05"], { id: "x", number: "INV-9" })], vendors, "2026-11-20")).toEqual([]);
  });
  it("before month-end close, lists what is due by the last day even if not late yet", () => {
    expect(expectedBills(inv, vendors, "2026-11-03")).toEqual([]);
    const r = missingBeforeClose(inv, vendors, "2026-11", "2026-11-03");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ expectedOn: "2026-11-05", daysLate: -2 });
    expect(missingBeforeClose(inv, vendors, "2026-10", "2026-10-31")).toEqual([]); // the October bill is here
  });
  it("a bill due after the month ends is not a close item", () => {
    const early = monthly(["2026-08-05", "2026-09-05", "2026-10-05"]);
    expect(missingBeforeClose(early, vendors, "2026-10", "2026-10-31")).toEqual([]); // the next one is due 5 November
    expect(missingBeforeClose(early, vendors, "2026-11", "2026-11-20")).toHaveLength(1);
  });
  it("quarterly and annual bills are not called late after one month", () => {
    const q = monthly(["2026-01-15", "2026-04-15", "2026-07-15"]);
    expect(expectedBills(q, vendors, "2026-10-30")).toHaveLength(1);
    expect(expectedBills(q, vendors, "2026-10-20")).toEqual([]);
    expect(expectedBills(q, vendors, "2026-09-20")).toEqual([]);
  });
  it("separates currencies and vendors, and uses the median of the last three amounts", () => {
    const a = monthly(["2026-08-05", "2026-09-05", "2026-10-05"]);
    const b = monthly(["2026-08-07", "2026-09-07", "2026-10-07"], { currency: "USD" }).map((x) => ({ ...x, id: `u${x.id}` }));
    const r = expectedBills([...a, ...b], vendors, "2026-11-30");
    expect(r.map((x) => x.currency).sort()).toEqual(["EUR", "USD"]);
    const spiky = [bill({ id: "s1", number: "a", date: "2026-08-05", total: "100.00" }), bill({ id: "s2", number: "b", date: "2026-09-05", total: "900.00" }), bill({ id: "s3", number: "c", date: "2026-10-05", total: "110.00" })];
    expect(expectedBills(spiky, vendors, "2026-11-30")[0].typicalAmount).toBe("110.00");
  });
  it("leaves out re-sent copies, credits, medical, voided, sample data, monitoring-off and cancelled vendors", () => {
    const resend = [...inv, { ...inv[2], id: "dup", createdAt: 99 }];
    expect(expectedBills(resend, vendors, "2026-11-20")).toHaveLength(1);
    expect(expectedBills(inv.map((i) => ({ ...i, isCredit: true })), vendors, "2026-11-20")).toEqual([]);
    expect(expectedBills(inv.map((i) => ({ ...i, medical: true })), vendors, "2026-11-20")).toEqual([]);
    expect(expectedBills(inv.map((i) => ({ ...i, source: "demo" as const })), vendors, "2026-11-20")).toEqual([]);
    expect(expectedBills(inv, vendors.map((v) => ({ ...v, monitoring: { enabled: false, notify: false } })), "2026-11-20")).toEqual([]);
    expect(expectedBills(inv, vendors.map((v) => ({ ...v, contract: { cancelledOn: "2026-10-31" } })), "2026-11-20")).toEqual([]);
  });
  it("gives up on a vendor that went silent for several cycles", () => {
    expect(expectedBills(inv, vendors, "2027-06-01")).toEqual([]);
  });
  it("is quiet on a bad date", () => { expect(expectedBills(inv, vendors, "tomorrow")).toEqual([]); });
});
