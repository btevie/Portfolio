import { describe, expect, it } from "vitest";
import { applyFills, FIRST_MESSAGE_DATE, stageLetter } from "./dispute-stages";
import type { AuditFinding, Invoice } from "./types";

const inv = { id: "i1", vendorId: "v1", vendorName: "Eneco", number: "2026-1", currency: "EUR" } as unknown as Invoice;
const finding = { id: "f1", title: "Fee not on earlier invoices", amountAtRisk: "40.00" } as unknown as AuditFinding;

describe("stageLetter", () => {
  it("Day 14 is a formal notice with the first-contact date left as a blank when nothing is logged", () => {
    const l = stageLetter("day14", inv, finding, "Sam", undefined, "2026-03-01");
    expect(l?.subject).toMatch(/Ingebrekestelling/);
    expect(l?.body).toContain(FIRST_MESSAGE_DATE);
    expect(l?.body).not.toContain("2026-03-01");
    expect(l?.body).toContain("€40.00");
  });
  it("Day 28 names the regulator", () => {
    const l = stageLetter("day28", inv, finding, "Sam", undefined, "2026-03-01");
    expect(l?.regulator?.name).toBeTruthy();
    expect(l?.subject).toMatch(/Complaint about Eneco/);
  });
});

describe("stageLetter with a case that has no dispute date yet", () => {
  it("ignores it and still builds the letter", () => {
    const existing = { id: "r1", vendorId: "v1", vendorName: "Eneco", title: "x", amount: "40.00", currency: "EUR", status: "flagged", notes: "", createdAt: "2026-03-01", updatedAt: "2026-03-01", events: [] } as never;
    expect(stageLetter("day14", inv, finding, "Sam", existing, "2026-03-01")?.body).toContain(FIRST_MESSAGE_DATE);
  });
});

describe("applyFills", () => {
  it("fills every occurrence and ignores empty values", () => {
    expect(applyFills("[account number] and [account number], [name]", { "[account number]": " 123 ", "[name]": "  " })).toBe("123 and 123, [name]");
  });
});
