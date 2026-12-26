import { describe, expect, it } from "vitest";
import { parseCsv, parseText } from "./extraction/parsers";
import { pdfLinesToText } from "./extraction/pdf-layout";
import { extractIbans } from "./audit/payment-guard";
import { reconcileMathFindings } from "./audit/reconcile-math";
import { wkiStaircaseFindings } from "./audit/wki-staircase";
import { taxRule } from "./audit/rules/tax";
import { makeFinding } from "./audit/rules/util";
import { invoiceExposure } from "./data/selectors";
import { createSeedState } from "./data/seed";
import { parseStatement } from "./payments/match";
import type { AuditContext } from "./audit/types";
import type { Invoice, InvoiceLineItem } from "./types";

const base = createSeedState().invoices.find((i) => !i.isCredit)!;
const line = (id: string, description: string, total: string, taxRate?: string): InvoiceLineItem => ({ id, description, quantity: "1", unitPrice: total, total, kind: "item", taxRate });
const bill = (extra: Partial<Invoice>): Invoice => ({ ...base, id: "a", currency: "EUR", discounts: "0.00", fees: "0.00", taxAmount: "0.00", taxRate: undefined, ...extra });
const ctx = { today: "2026-12-01", invoices: [], contractRates: [], config: { roundingTolerance: "0.01" } } as unknown as AuditContext;

describe("figures", () => {
  const csv = (quantity: string, price: string, extra = "") => parseCsv(`description,quantity,unit_price,discounts,tax_rate\nWidget,${quantity},${price},${extra},9.375`, "EUR");
  it("reads a bare dot group as thousands and leaves rates and 0.x alone", () => {
    const r = csv("1", "1.250", "-10");
    expect([r.lines[0].unitPrice, r.discounts, r.taxRate]).toEqual(["1250", "10.00", "9.375"]);
    expect(csv("0.250", "4").lines[0].quantity).toBe("0.250");
  });
});

describe("IBAN in a PDF header or footer", () => {
  const rows = ["Acme B.V.", "Hosting 1 10,00 10,00", "Totaal 10,00", "IBAN NL91 ABNA 0417 1643 00 BIC ABNANL2A"];
  it("reaches the payment guard", () => {
    const r = parseText(pdfLinesToText(rows), "EUR", "pdf");
    expect(r.payDetails?.iban).toBe("NL91ABNA0417164300");
    expect(extractIbans(bill({ payDetails: r.payDetails, lineItems: [] }))).toEqual(["NL91ABNA0417164300"]);
  });
  it("does not read a following BIC as part of a 16-character account", () => {
    expect(pdfLinesToText(["IBAN BE68 5390 0754 7034 BIC KRED BE BB"])).toContain("IBAN: BE68539007547034");
  });
  it("skips the customer's own account on a direct-debit line", () => {
    expect(pdfLinesToText(["Wij incasseren van NL91 ABNA 0417 1643 00"])).not.toContain("IBAN:");
  });
});

describe("tax", () => {
  it("accepts tax inside a total printed as the subtotal", () => {
    const inv = bill({ lineItems: [line("l1", "Service", "100.00", "21")], subtotal: "121.00", total: "121.00", taxAmount: "21.00" });
    expect(taxRule(inv, ctx).filter((f) => f.id.endsWith(":amount"))).toEqual([]);
  });
  it("asks about VAT on a statutory collection fee", () => {
    const inv = bill({ lineItems: [line("l1", "Incassokosten", "40.00", "21")], subtotal: "40.00", taxAmount: "8.40", total: "48.40" });
    expect(wkiStaircaseFindings(inv, ctx).find((f) => f.id.endsWith("nl-bik-vat"))?.amountAtRisk).toBe("8.40");
  });
});

describe("sub-bundle", () => {
  const lines = (desc: string) => [line("l1", desc, "100.00"), line("l2", "Seat A", "50.00"), line("l3", "Seat B", "50.00")];
  it("needs a summary word when the lines already add up to the subtotal", () => {
    expect(reconcileMathFindings(bill({ lineItems: lines("Plan"), subtotal: "200.00", total: "200.00" }))).toEqual([]);
    expect(reconcileMathFindings(bill({ lineItems: lines("Bundle"), subtotal: "200.00", total: "200.00" }))).toHaveLength(1);
  });
});

describe("money at stake", () => {
  it("counts one line once when several rules flag it", () => {
    const inv = bill({ lineItems: [line("x-l1", "Fee", "30.00"), line("x-l11", "Other", "30.00")] });
    const f = (ruleId: "contract_rate" | "price_history" | "unexpected_fee", key: string, amountAtRisk: string) =>
      makeFinding(inv, { ruleId, key, amountAtRisk } as Parameters<typeof makeFinding>[1]);
    expect(invoiceExposure([f("contract_rate", "rate-r-x-l1", "5.00"), f("price_history", "unit-delta-x-l1", "7.00"), f("unexpected_fee", "addon-x-l1", "30.00"), f("unexpected_fee", "addon-x-l11", "2.00")], "500.00").toFixed(2)).toBe("32.00");
  });
});

describe("statement currency column", () => {
  it("keeps each payment's currency", () => {
    expect(parseStatement("Date,Description,Amount,Currency\n2026-11-01,ACME,-10.00,usd", { convention: "negative-out" }).txs[0].currency).toBe("USD");
  });
});
