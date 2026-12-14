import { describe, expect, it } from "vitest";
import { balanceBilling } from "./domain/medical-rules";
import { billTable } from "./extraction/eml";
import { mentions } from "./ingest/reply-link";
import { createSeedState } from "./data/seed";
import { maskText, matcher, privateTerms } from "./redact";
import { findCycle } from "./quant/extreme/spectral";
import { applyEvent } from "./recovery";
import type { MedicalBill, RecoveryRecord } from "./types";

describe("review fixes", () => {
  it("keeps a charge that merely starts with a total word", () => {
    const html = "<table><tr><th>Description</th><th>Amount</th></tr><tr><td>Tax advisory</td><td>20.00</td></tr><tr><td>VAT (21%)</td><td></td><td>4.20</td></tr><tr><td>Total</td><td>24.20</td></tr></table>";
    const out = billTable(html);
    expect(out[0]).toContain("Tax advisory |");
    expect(out.some((l) => l.startsWith("Total:"))).toBe(true);
  });
  it("never pairs an insurer line by order when two share a code", () => {
    const line = { id: "l1", description: "99213 office visit", quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" as const };
    const eob = (id: string, allowed: string) => ({ id, label: `other ${id}`, code: "99213", patientOwes: "0.00", allowed });
    expect(balanceBilling({ lineItems: [line] }, { deadlines: [], eobLines: [eob("a", "80.00"), eob("b", "90.00")] } as MedicalBill)).toEqual([]);
    expect(balanceBilling({ lineItems: [line] }, { deadlines: [], eobLines: [eob("a", "80.00")] } as MedicalBill)).toHaveLength(1);
  });
  it("reads total labels without backtracking and keeps products that start with Total", () => {
    const row = (label: string) => `<table><tr><th>Description</th><th>Amount</th></tr><tr><td>Hosting</td><td>10.00</td></tr><tr><td>${label}</td><td>12.10</td></tr></table>`;
    for (const label of ["Total amount due", "Total payable", "VAT (21%)", "Total USD:", "Total incl. VAT"]) expect(billTable(row(label)).some((l) => /^(Total|Tax)[^|]*: 12\.10$/.test(l))).toBe(true);
    expect(billTable(row("Total care plan")).some((l) => l.startsWith("Total care plan |"))).toBe(true);
    const start = Date.now();
    billTable(row(`Total${" $".repeat(38)} X`));
    expect(Date.now() - start).toBeLessThan(500);
  });
  it("keeps the reminder while part of a promised refund is still coming", () => {
    const r = { id: "c", vendorId: "v", vendorName: "A", title: "t", amount: "30.00", currency: "EUR", status: "credit_issued", confirmedAmount: "30.00", followUpDate: "2026-11-10", notes: "", createdAt: "2026-11-01", updatedAt: "2026-11-01" } as RecoveryRecord;
    expect(applyEvent(r, { kind: "received", date: "2026-12-01", amount: "10.00" }, "2026-12-05").followUpDate).toBe("2026-11-10");
    expect(applyEvent(r, { kind: "received", date: "2026-12-01", amount: "30.00" }, "2026-12-05").followUpDate).toBeUndefined();
  });
  it("finds a repeating charge quickly in a long history", () => {
    const start = Date.now();
    expect(findCycle(Array.from({ length: 120 }, (_, i) => [10000, 10000, 20000][i % 3]))).toMatchObject({ period: 3, phase: 2, extra: 10000 });
    expect(Date.now() - start).toBeLessThan(900);
  });
  it("does not read an amount as an all-digit invoice number", () => {
    expect(mentions("We refunded 10.01 today", "10-01")).toBe(false);
    expect(mentions("About invoice 10-01", "10-01")).toBe(true);
    expect(mentions("About invoice AC - 1001", "AC-1001")).toBe(true);
  });
  it("masks the first name when it appears on its own", () => {
    const seed = createSeedState();
    const state = { ...seed, user: { ...seed.user, name: "Marijke de Vries" } };
    expect(maskText("Thanks, Marijke", matcher(privateTerms(state)))).not.toContain("Marijke");
  });
});
