import { describe, expect, it } from "vitest";
import { FIXED_HOLIDAYS, arrivalOf, monthEnd, prePaymentItems, rushWindow, timingFlag, timingHeld } from "./pre-payment";
import type { ApState, Invoice } from "../types";

const bill = (o: Partial<Invoice> = {}): Invoice => ({ id: "i1", vendorId: "v1", vendorName: "Acme", number: "A-1", date: "2026-12-22", dueDate: "2027-01-21", currency: "EUR", lineItems: [], subtotal: "0.00", taxTotal: "0.00", total: "0.00", paymentStatus: "unpaid", source: "upload", ...o } as unknown as Invoice);

describe("rushWindow", () => {
  it("flags up to 3 days before a fixed holiday, including the day itself", () => {
    expect(rushWindow("2026-12-22")?.kind).toBe("holiday");
    expect(rushWindow("2026-12-22")?.target).toBe("2026-12-25");
    expect(rushWindow("2026-12-25")?.target).toBe("2026-12-25");
    expect(rushWindow("2026-12-21")).toBeNull();
  });
  it("looks across the year boundary", () => {
    const f = rushWindow("2026-12-30");
    expect(f?.kind).toBe("holiday");
    expect(f?.target).toBe("2027-01-01");
  });
  it("flags the last two days of a month, not the rest", () => {
    expect(rushWindow("2026-11-30")?.kind).toBe("month_end");
    expect(rushWindow("2026-11-29")?.kind).toBe("month_end");
    expect(rushWindow("2026-11-28")).toBeNull();
    expect(rushWindow("2024-02-29")?.kind).toBe("month_end"); // leap day
    expect(rushWindow("2026-02-27")?.kind).toBe("month_end");
    expect(rushWindow("2026-02-26")).toBeNull();
  });
  it("uses your own holiday dates", () => {
    expect(rushWindow("2026-08-10")).toBeNull();
    expect(rushWindow("2026-08-10", ["2026-08-12"])?.target).toBe("2026-08-12");
  });
  it("is deterministic and ignores unreadable dates", () => {
    expect(rushWindow("2026-12-23")).toEqual(rushWindow("2026-12-23"));
    expect(rushWindow("not a date")).toBeNull();
    expect(Object.keys(FIXED_HOLIDAYS)).toContain("12-25");
    expect(monthEnd("2026-02-10")).toBe("2026-02-28");
  });
});

describe("timingFlag", () => {
  it("uses the day Overbill read the bill when known, else the bill date", () => {
    expect(arrivalOf(bill({ date: "2026-10-01", integrity: { version: 1, payloadSha256: "x", ingestedAt: "2026-12-23T09:00:00Z" } }))).toBe("2026-12-23");
    expect(arrivalOf(bill({ date: "2026-10-01" }))).toBe("2026-10-01");
  });
  it("holds until confirmed, and the confirmation covers only that arrival", () => {
    const inv = bill();
    const f = timingFlag(inv, undefined)!;
    expect(timingHeld(f)).toBe(true);
    const ap: ApState = { timingOk: { i1: { sig: f.sig, on: "2026-12-23" } } };
    expect(timingHeld(timingFlag(inv, ap))).toBe(false);
    expect(timingHeld(timingFlag(bill({ date: "2026-12-23" }), ap))).toBe(true); // a different arrival needs its own confirmation
  });
  it("ignores paid bills and credit notes", () => {
    expect(timingFlag(bill({ paymentStatus: "paid" }), undefined)).toBeNull();
    expect(timingFlag(bill({ isCredit: true }), undefined)).toBeNull();
  });
});

describe("prePaymentItems", () => {
  it("lists changed bank details and rush timing together, each with its own confirmation", () => {
    const items = prePaymentItems(bill(), undefined, { hold: true, cleared: false, headline: "Check before paying: account" });
    expect(items.map((i) => [i.kind, i.confirmed])).toEqual([["bank", false], ["timing", false]]);
    const f = timingFlag(bill(), undefined)!;
    const cleared = prePaymentItems(bill(), { timingOk: { i1: { sig: f.sig, on: "2026-12-23" } } }, { hold: true, cleared: true, headline: "x" });
    expect(cleared.every((i) => i.confirmed)).toBe(true);
  });
  it("is empty for an ordinary bill", () => {
    expect(prePaymentItems(bill({ date: "2026-12-10" }), undefined, { hold: false, cleared: false, headline: "" })).toEqual([]);
  });
});
