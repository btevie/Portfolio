import { describe, expect, it } from "vitest";
import { ctx, invoice, line } from "./audit/eval/fixtures";
import { expectedBills, intervalWords } from "./expected-bills";
import type { Invoice } from "./types";

void ctx;
const bill = (id: string, number: string, date: string, total = "100.00", extra: Partial<Invoice> = {}): Invoice =>
  invoice({ id, number, date, dueDate: date, createdAt: Number(id.replace(/\D/g, "")) || 1, lines: [line("Hosting", "1", total)], ...extra });
const monthly = [bill("1", "A-1", "2026-08-01"), bill("2", "A-2", "2026-09-01"), bill("3", "A-3", "2026-10-01")];

describe("expected bills", () => {
  it("flags a monthly bill that is late past its grace period", () => {
    const [e] = expectedBills(monthly, "2026-11-20");
    expect(e.state).toBe("overdue");
    expect(e.expectedOn).toBe("2026-11-01"); // median of gaps 31 and 30 rounds to 31
    expect(e.daysLate).toBeGreaterThan(5);
  });
  it("stays quiet inside the grace period", () => { expect(expectedBills(monthly, "2026-11-03")).toEqual([]); });
  it("warns before close when the bill is expected by month end and not here", () => {
    const [e] = expectedBills(monthly, "2026-11-01", { closeDate: "2026-11-30" });
    expect(e.state).toBe("due_before_close");
  });
  it("does not warn before close for a bill expected after close", () => {
    expect(expectedBills(monthly, "2026-10-15", { closeDate: "2026-10-31" })).toEqual([]);
  });
  it("needs three bills and a steady rhythm", () => {
    expect(expectedBills(monthly.slice(0, 2), "2026-12-20")).toEqual([]);
    const ragged = [bill("1", "B-1", "2026-03-01"), bill("2", "B-2", "2026-04-20"), bill("3", "B-3", "2026-05-05"), bill("4", "B-4", "2026-08-30")];
    expect(expectedBills(ragged, "2026-12-01")).toEqual([]);
  });
  it("treats a vendor silent for over two cycles as gone, and a pattern that already broke as not expected", () => {
    expect(expectedBills(monthly, "2027-02-15")).toEqual([]);
    expect(expectedBills([...monthly, bill("4", "A-4", "2026-10-04")], "2026-12-20")).toEqual([]);
  });
  it("counts a suffixed re-send once, so it does not fake a short gap", () => {
    const withResend = [...monthly, bill("4", "A-3-A", "2026-10-03")];
    expect(expectedBills(withResend, "2026-11-20")).toHaveLength(1);
  });
  it("ignores credits, voided bills and skipped vendors; keeps currencies apart", () => {
    expect(expectedBills(monthly.map((b) => ({ ...b, isCredit: true })), "2026-11-20")).toEqual([]);
    expect(expectedBills(monthly, "2026-11-20", { skipVendorIds: new Set([monthly[0].vendorId]) })).toEqual([]);
    expect(expectedBills([monthly[0], monthly[1], { ...monthly[2], currency: "USD" }], "2026-11-20")).toEqual([]);
  });
  it("handles weekly and annual rhythms and words them plainly", () => {
    const weekly = ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26"].map((d, n) => bill(`${n + 1}`, `W-${n}`, d));
    expect(expectedBills(weekly, "2026-11-12")[0].intervalDays).toBe(7);
    expect(intervalWords(30)).toBe("every month"); expect(intervalWords(7)).toBe("every week"); expect(intervalWords(45)).toBe("every 45 days");
  });
  it("is deterministic", () => { expect(expectedBills(monthly, "2026-11-20")).toEqual(expectedBills([...monthly].reverse(), "2026-11-20")); });
});
