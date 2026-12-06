import { describe, expect, it } from "vitest";
import { createSeedState } from "./data/seed";
import { parseStoredState } from "./data/validate-state";
import { fxLedger, fxSpread } from "./fx-audit";
import { buildDraft, parseCapture } from "./quick-capture";
import { parsePriceLines, reconcile } from "./three-way";
import type { Invoice, QuoteTerms } from "./types";

const bill = (over: Partial<Invoice> = {}): Invoice => ({ ...buildDraft({ vendor: "Acme", billed: "64.90", reason: "hosting", atStake: "0.00" }, [], "EUR", "2026-11-01", 14).invoice, ...over });

describe("FX spread", () => {
  it("finds the markup to the cent from a rate or a charged amount", () => {
    const base = { home: "EUR", midRate: "0.90", date: "2026-11-01" };
    expect(fxSpread("100.00", { ...base, appliedRate: "0.936" })).toMatchObject({ fair: "90.00", charged: "93.60", markup: "3.60", pct: "4.00", level: "dcc" });
    expect(fxSpread("100.00", { ...base, charged: "91.00" }).level).toBe("markup");
    expect(fxSpread("100.00", { ...base, charged: "89.00" }).level).toBe("ok");
    expect(fxSpread("100.00", { home: "JPY", midRate: "150.005", date: "2026-11-01", charged: "15001" })).toMatchObject({ fair: "15001", markup: "0" });
  });
  it("never adds a bill without a rate into the home total", () => {
    const l = fxLedger([bill(), bill({ id: "b", currency: "USD" })], "EUR");
    expect(l.home).toBe("64.90");
    expect(l.missing).toHaveLength(1);
  });
});

describe("3-way match", () => {
  const terms: QuoteTerms = { ref: "Q1", currency: "EUR", prices: [{ match: "hosting", unitPrice: "49.99" }] };
  it("reports contract and debit gaps exactly", () => {
    const [r] = reconcile([bill()], terms, [{ date: "2026-11-05", description: "SEPA ACME BV", amount: "66.00", line: 2 }]);
    expect(r.contractGap).toBe("14.91");
    expect(r.debitGap).toBe("1.10");
  });
  it("splits cap excess, flags an expired discount and an early re-bill, and uses a debit once", () => {
    const t: QuoteTerms = { ...terms, prices: [{ match: "hosting", unitPrice: "60", maxQuantity: "0.5" }], cycle: "monthly", discountPct: "10", discountEnds: "2026-10-01" };
    const rows = reconcile([bill(), bill({ id: "b", number: "B", date: "2026-11-10" })], t, [{ date: "2026-11-12", description: "acme", amount: "64.90", line: 2 }]);
    expect(rows[0].gaps.map((g) => g.kind)).toEqual(["price", "cap", "discount-expired"]);
    expect(rows[1].gaps.map((g) => g.kind)).toContain("cycle");
    expect(rows.filter((r) => r.debit)).toHaveLength(1);
  });
  it("reads price lines and rejects junk", () => {
    expect(parsePriceLines("storage, abc").error).toBeDefined();
    expect(parsePriceLines("storage; 0,02; 1000").prices).toEqual([{ match: "storage", unitPrice: "0.02", maxQuantity: "1000" }]);
  });
});

describe("quick capture", () => {
  it("reads the one-line form", () => {
    expect(parseCapture("Vendor 64.90 expected 49.99 duplicate")).toMatchObject({ vendor: "Vendor", billed: "64.90", expected: "49.99", reason: "duplicate", atStake: "14.91" });
    expect(parseCapture("Office 365 €12,50 double charge")).toMatchObject({ vendor: "Office 365", billed: "12.50", currency: "EUR", atStake: "12.50" });
    expect(parseCapture("Acme 10 late fee")).toMatchObject({ atStake: "0.00" });
    expect(parseCapture("64.90")).toHaveProperty("error");
    expect(parseCapture("Acme $10 expected €8")).toHaveProperty("error");
  });
});

describe("saved data", () => {
  it("keeps the new fields and drops only a malformed one", () => {
    const s = createSeedState();
    const d = buildDraft({ vendor: "Acme", billed: "64.90", reason: "", atStake: "0.00" }, [], "EUR", "2026-11-01", 14);
    const vendor = { ...d.newVendor!, contract: { noticeDays: 30, quote: { ref: "q", currency: "EUR", prices: [{ match: "", unitPrice: "x" }] } } };
    const ok = { home: "USD", midRate: "1.1", date: "2026-11-01", charged: "75.00" };
    const out = parseStoredState(JSON.stringify({ ...s, vendors: [...s.vendors, vendor], invoices: [{ ...d.invoice, fxCharge: ok }] }))!.state;
    expect(out.invoices[0].fxCharge).toEqual(ok);
    expect(out.vendors.find((v) => v.id === vendor.id)!.contract).toEqual({ noticeDays: 30 });
  });
});
