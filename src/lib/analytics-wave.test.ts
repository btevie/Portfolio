import { describe, expect, it } from "vitest";
import { fillMonths } from "./analytics";
import { safeCsvCell } from "./csv-safe";
import { applyEvent, caseAging, nextAction } from "./recovery";
import type { RecoveryRecord } from "./types";

const base: RecoveryRecord = { id: "r", vendorId: "v", vendorName: "V", title: "T", amount: "100.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-11-01", updatedAt: "2026-11-01", events: [] };

describe("dispute ageing", () => {
  it("a closed case stops ageing even after later edits", () => {
    const r = { ...base, status: "recovered" as const, updatedAt: "2026-12-20", events: [{ id: "m", kind: "received" as const, text: "x", amount: "100.00", date: "2026-11-11", at: "2026-11-11T12:00:00.000Z" }] };
    expect(caseAging(r, "2026-12-25").daysOpen).toBe(10);
  });
  it("money or an undated promise clears a follow-up date that has passed, and keeps a later one", () => {
    const r = { ...base, followUpDate: "2026-11-10" };
    expect(applyEvent(r, { kind: "received", date: "2026-12-01", amount: "10.00" }, "2026-12-05").followUpDate).toBeUndefined();
    expect(applyEvent(r, { kind: "promise", amount: "10.00" }, "2026-12-05").followUpDate).toBeUndefined();
    expect(applyEvent({ ...r, followUpDate: "2026-12-20" }, { kind: "received", date: "2026-12-01", amount: "10.00" }, "2026-12-05").followUpDate).toBe("2026-12-20");
  });
  it("a case not raised yet can still be overdue", () => {
    expect(nextAction({ ...base, status: "flagged", followUpDate: "2026-12-01" }, "2026-12-05")).toMatchObject({ overdueDays: 4, tone: "bad" });
  });
});

describe("charts and exports", () => {
  it("fills missing months", () => {
    const m = (month: string) => ({ month, total: 1, invoiceIds: [], flaggedIds: [], flagged: false });
    expect(fillMonths([m("2025-11"), m("2026-02")]).map((x) => x.month)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(fillMonths([])).toEqual([]);
  });
  it("drops control characters, repairs broken surrogates and keeps Unicode", () => {
    expect(safeCsvCell("Café\u0000 €\ud800")).toBe("Café €�");
  });
});
