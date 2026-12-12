import { describe, expect, it } from "vitest";
import { backupNudgeDue, backupNudgeFacts } from "@/components/backup-nudge";
import { reviewKey } from "./flagged-review";
import { proofText, varianceLine } from "./proof";
import { spendDrift } from "./vendors/drift";
import type { AppState, AuditFinding, Invoice } from "./types";

const inv = { currency: "EUR", lineItems: [], vendorName: "Meridian", number: "MA-1" } as unknown as Invoice;
const f = (o: Partial<AuditFinding>) => ({ id: "x", ruleId: "contract_rate", title: "Rate", expected: "€90.00", actual: "€96.00", difference: "€6.00", amountAtRisk: "6.00", evidence: [], confidence: "high", ...o }) as unknown as AuditFinding;

describe("variance proof", () => {
  it("subtracts exactly", () => {
    expect(varianceLine(f({}), inv)).toContain("Expected €90.00 vs. Billed €96.00 = Variance +€6.00");
    expect(varianceLine(f({ expected: "€0.30", actual: "€0.10" }), inv)).toMatch(/Variance [-−]€0\.20/);
  });
  it("claims no variance without two amounts", () => {
    expect(varianceLine(f({ expected: "30 days", actual: "14 days" }), inv)).toBe("Expected 30 days vs. Billed 14 days");
  });
  it("copies vendor, line and amount at stake, and flags a mismatch", () => {
    const t = proofText(f({ difference: "€7.00" }), inv);
    for (const s of ["Meridian MA-1: Rate", "Variance +€6.00", "At stake: €6.00", "does not match"]) expect(t).toContain(s);
  });
});

describe("review keys", () => {
  it("steps and decides", () => {
    expect(reviewKey({ key: "j" }, false)).toEqual({ type: "step", by: 1 });
    expect(reviewKey({ key: "ArrowLeft" }, false)).toEqual({ type: "step", by: -1 });
    expect(reviewKey({ key: "d" }, false)).toEqual({ type: "decide", kind: "dismiss" });
  });
  it("ignores typing, modifiers and held-down decisions", () => {
    expect(reviewKey({ key: "c" }, true)).toBeNull();
    expect(reviewKey({ key: "c", metaKey: true }, false)).toBeNull();
    expect(reviewKey({ key: "c", repeat: true }, false)).toBeNull();
    expect(reviewKey({ key: "constructor" }, false)).toBeNull();
  });
});

describe("spend drift", () => {
  const s = (...t: string[]) => t.map((total) => ({ total, currency: "EUR" as const }));
  it.each([
    [s("100.00", "105.00", "112.45"), "+12.5% over 3 bills"],
    [s("200.00", "190.00", "180.00"), "−10.0% over 3 bills"],
    [s("100.00", "150.00", "100.00"), null],
    [s("100.00", "120.00"), null],
    [s("0.00", "10.00", "20.00"), null],
  ])("%j", (bills, want) => expect(spendDrift(bills)).toBe(want));
  it("uses only the window and refuses mixed currencies", () => {
    expect(spendDrift(s("1.00", "100.00", "105.00", "110.00"), 3)).toBe("+10.0% over 3 bills");
    expect(spendDrift([...s("1.00", "2.00"), { total: "3.00", currency: "USD" }])).toBeNull();
  });
});

describe("backup cue", () => {
  const state = (dates: number[]) => ({ recovery: [], invoices: dates.map((createdAt) => ({ source: "upload", extraction: "csv", createdAt })) }) as unknown as AppState;
  const due = (dates: number[], age: number | null) => backupNudgeDue(backupNudgeFacts(state(dates), 100), age);
  it("stays quiet with nothing to lose or a fresh backup", () => {
    expect(due([], null)).toBe(false);
    expect(due([101, 102, 103, 104], 2)).toBe(false);
  });
  it("appears when never backed up, stale, or 5 bills behind", () => {
    expect(due([1], null)).toBe(true);
    expect(due([1], 14)).toBe(true);
    expect(due([101, 102, 103, 104, 105], 2)).toBe(true);
  });
});
