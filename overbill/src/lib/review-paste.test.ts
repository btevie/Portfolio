import { describe, expect, it } from "vitest";
import { parseContractText } from "./audit/contract-parser";
import { suggestLink } from "./credits";
import { createSeedState } from "./data/seed";
import { shrinkflationFindings } from "./insights/shrinkflation";
import { applyCorrections, findDuplicatePayments } from "./payments/match";
import { recurringSignals } from "./recurring-watch";
import type { AuditContext } from "./audit/types";
import type { Invoice, InvoiceLineItem } from "./types";

const base = createSeedState().invoices.find((i) => !i.isCredit)!;
const line = (description: string, quantity: string, unitPrice: string, id = description): InvoiceLineItem =>
  ({ id, description, quantity, unitPrice, total: (Number(quantity) * Number(unitPrice)).toFixed(2), kind: "item" });
const bill = (id: string, date: string, total: string, extra: Partial<Invoice> = {}): Invoice =>
  ({ ...base, id, number: id, date, dueDate: date, total, vendorId: "v", vendorName: "Acme Cloud", currency: "EUR", extraction: "text", isCredit: false, voided: undefined, lineItems: [], ...extra });
const none = { dismissed: new Set<string>(), removed: new Set<number>(), relinked: new Map<string, string>() };

describe("payments that differ in amount", () => {
  it.each([["95.00", "100.00"], ["100.00", "105.00"]])("keeps the overpaid amount after corrections (%s then %s)", (a, b) => {
    const dups = findDuplicatePayments([a, b].map((amount, n) => ({ date: "2026-11-0" + (n + 1), description: "ACME CLOUD INV-900", amount, line: n + 2 })), [bill("INV-900", "2026-10-30", "100.00")]);
    expect(applyCorrections(dups, none).shown[0].refundable.toFixed(2)).toBe(dups[0].refundable.toFixed(2));
  });
});

describe("unchanged seats", () => {
  it("follows every seat line, not only the first", () => {
    const bills = [5, 6, 7, 8].map((n, k) => bill(`S-${k}`, `2026-0${k + 5}-01`, `${200 + n}.00`, { lineItems: [line("Admin seats", String(n), "10.00"), line("Developer seats", "15", "10.00")] }));
    const s = recurringSignals(bills, "2026-08-05").find((x) => x.kind === "ghost_seats");
    expect(s?.headline).toBe("15 seats unchanged across 4 bills");
  });
});

describe("shrinkflation", () => {
  const run = (now: InvoiceLineItem) => {
    const before = bill("P-1", "2026-09-01", "50.00", { lineItems: [line("Data bundle 20 GB", "1", "50.00")] });
    const inv = bill("P-2", "2026-10-01", "50.00", { lineItems: [now] });
    return shrinkflationFindings(inv, { today: "2026-10-02", invoices: [before, inv], contractRates: [], config: {} } as unknown as AuditContext);
  };
  it("stays quiet when the same capacity is split into two packs", () => expect(run(line("Data bundle 10 GB", "2", "25.00"))).toEqual([]));
  it("flags less capacity for the same money", () => expect(run(line("Data bundle 8 GB", "2", "25.00"))).toHaveLength(1));
});

describe("written contract dates", () => {
  it.each([["Verlenging per 1 april 2027.", "2027-04-01"], ["Renews on April 1, 2027.", "2027-04-01"], ["Einddatum 15 maart 2027", "2027-03-15"],
    ["Gestart op 1 maart 2025, verlenging per 1 mei 2027.", "2027-05-01"]])("%s", (text, iso) => expect(parseContractText(text).renewalDate).toBe(iso));
  it("refuses a day that does not exist", () => expect(parseContractText("Einddatum 31 februari 2027").renewalDate).toBeUndefined());
});

describe("credit note suggestion", () => {
  const credit = bill("C-1", "2026-11-10", "30.00", { isCredit: true });
  const bills = [bill("B-1", "2026-09-01", "80.00"), bill("B-2", "2026-10-01", "30.00")];
  const state = { invoices: [...bills, credit], recovery: [] };
  it("prefers flagged money over a matching total", () => expect(suggestLink(state, credit, [{ invoiceId: "B-1", amountAtRisk: "30.00" }])?.invoice.id).toBe("B-1"));
  it("falls back to the total", () => expect(suggestLink(state, credit, [])?.invoice.id).toBe("B-2"));
  it("does not guess between two", () => expect(suggestLink(state, credit, bills.map((b) => ({ invoiceId: b.id, amountAtRisk: "30.00" })))).toBeNull());
});
