import { describe, expect, it } from "vitest";
import { invoiceNumberBase } from "../normalize";

describe("invoiceNumberBase", () => {
  it.each([["INV-500", "500"], ["INV-500-A", "500"], ["INV-500 rev1", "500"], ["INV-500 Rev. 2", "500"], ["500 (2)", "500"], ["500_v2", "500"], ["500 copy", "500"], ["500/R2", "500"], ["#0500-B", "500"]])("%s -> %s", (a, b) => expect(invoiceNumberBase(a)).toBe(b));
  it("keeps digits that belong to the number", () => { expect(invoiceNumberBase("INV-501")).toBe("501"); expect(invoiceNumberBase("2026-0042")).toBe("20260042"); });
  it("returns empty when nothing numeric is left", () => { expect(invoiceNumberBase("copy")).toBe(""); expect(invoiceNumberBase("")).toBe(""); });
});

import type { Invoice } from "../../types";
import { ctx, invoice, line } from "../eval/fixtures";
import { duplicateInvoiceRule } from "./duplicates";

const mk = (id: string, number: string, date: string, total: string, createdAt: number): Invoice =>
  invoice({ id, number, date, dueDate: date, createdAt, lines: [line("Hosting plan", "1", total)] });
const run = (earlier: Invoice, now: Invoice) => duplicateInvoiceRule(now, ctx([earlier, now])).filter((f) => f.id.includes("revision"));

describe("suffix-normalised duplicate", () => {
  const first = mk("a", "INV-500", "2026-03-01", "100.00", 1);
  it("flags a suffixed re-issue with the same total at medium confidence", () => {
    const [f] = run(first, mk("b", "INV-500-A", "2026-03-04", "100.00", 2));
    expect(f.confidence).toBe("medium");
    expect(f.amountAtRisk).not.toBe("0.00");
  });
  it("flags 'rev1' with a changed total as a low-confidence revision, nothing at risk", () => {
    const [f] = run(first, mk("b", "INV-500 rev1", "2026-03-10", "110.00", 2));
    expect(f.confidence).toBe("low");
    expect(f.amountAtRisk).toBe("0.00");
  });
  it("stays quiet for the next invoice number, a far-apart date, or another vendor", () => {
    expect(run(first, mk("b", "INV-501", "2026-03-04", "100.00", 2))).toEqual([]);
    expect(run(first, mk("b", "INV-500-A", "2026-09-04", "100.00", 2))).toEqual([]);
    expect(run(first, { ...mk("b", "INV-500-A", "2026-03-04", "100.00", 2), vendorId: "other", vendorName: "Other Ltd" })).toEqual([]);
  });
});
