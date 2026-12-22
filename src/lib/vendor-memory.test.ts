import { describe, expect, it } from "vitest";
import { chaseAfterDays, ordinal, timesFlagged, vendorMemory, yearCatches } from "./vendor-memory";
import type { AppState, AuditFinding, RecoveryRecord } from "./types";

const bill = (id: string, date: string) => ({ id, vendorId: "v", date, currency: "EUR", isCredit: false });
const finding = (id: string, informational?: true) => ({ id, ruleId: "duplicate", ...(informational ? { informational } : {}) }) as unknown as AuditFinding;
const event = (kind: string, date: string) => ({ id: `${kind}${date}`, at: `${date}T10:00:00Z`, date, kind, text: "" });
const rec = (id: string, sent: string, answered: string, extra: Partial<RecoveryRecord> = {}) =>
  ({ id, vendorId: "v", vendorName: "V", title: id, amount: "20.00", currency: "EUR", status: "disputed", notes: "", createdAt: sent, updatedAt: answered, events: [event("disputed", sent), event("vendor_response", answered)], ...extra }) as unknown as RecoveryRecord;

const state = {
  invoices: [bill("a", "2026-01-05"), bill("b", "2026-02-05"), bill("c", "2025-03-05")],
  decisions: {},
  recovery: [
    rec("one", "2026-01-10", "2026-01-20", { sentMessage: "Please credit it.", appliedAmount: "12.00" }),
    rec("two", "2026-02-10", "2026-02-24", { sentMessage: "Please credit it.", appliedAmount: "3.00" }),
    rec("gone", "2026-02-10", "2026-02-11", { status: "dismissed", sentMessage: "Other" }),
  ],
} as unknown as AppState;
const audits = { a: { findings: [finding("fa"), finding("note", true)] }, b: { findings: [finding("fb")] }, c: { findings: [finding("fc")] } };

describe("vendor memory", () => {
  it("counts flagged bills, money back, reply time and the wording that worked", () => {
    const m = vendorMemory(state, audits, "v");
    expect(m.flagged).toEqual([{ ruleId: "duplicate", bills: 3 }]);
    expect(m.back).toEqual([{ currency: "EUR", amount: "15.00" }]);
    expect(m.reply).toEqual({ days: 12, cases: 2 });
    expect(m.worked.map((w) => w.message)).toEqual(["Please credit it."]);
  });
  it("numbers a catch by the bills up to that date", () => {
    expect(timesFlagged(state, audits, "v", "duplicate", "2026-01-05")).toBe(2);
    expect([1, 2, 3, 4, 11, 22].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "22nd"]);
  });
  it("only moves the chase date once two cases show a pattern", () => {
    expect(chaseAfterDays({ days: 12, cases: 1 })).toBeNull();
    expect(chaseAfterDays({ days: 12, cases: 2 })).toBe(14);
    expect(chaseAfterDays({ days: 90, cases: 4 })).toBe(30);
  });
  it("sums one year", () => {
    expect(yearCatches(state, audits, "2026")).toEqual({ bills: 2, problems: 2, back: [{ currency: "EUR", amount: "15.00" }] });
  });
});
