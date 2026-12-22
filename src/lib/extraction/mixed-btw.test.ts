import { describe, expect, it } from "vitest";
import { arithmeticRule } from "../audit/rules/arithmetic";
import { taxRule } from "../audit/rules/tax";
import { DEFAULT_CONFIG } from "../audit/types";
import { parseText } from "./parsers";
import { pdfLinesToText } from "./pdf-layout";

const bill = (lines: string[]) => [
  "De Kas Vergaderlocatie B.V.", "Factuurnummer: DK-2026-018", "Factuurdatum: 01-12-2026", "Vervaldatum: 15-12-2026", ...lines,
  "Subtotaal € 935,00", "BTW 21% over € 560,00: € 117,60", "BTW 9% over € 375,00: € 33,75", "Totaal te betalen € 1.086,35",
];
const MARKED = ["Zaalhuur (21% BTW) € 560,00", "Lunch (9% BTW) — 16 × € 22,50 € 375,00"];
const UNMARKED = ["Zaalhuur 1 x 560,00 560,00", "Lunch 16 x 22,50 375,00"];

describe("a Dutch bill with 21% and 9% BTW", () => {
  for (const [path, read] of [["pasted text", (l: string[]) => l.join("\n")], ["PDF", pdfLinesToText]] as const) {
    it(`keeps both lines, their quantities and rates (${path})`, () => {
      const r = parseText(read(bill(MARKED)), "EUR");
      expect(r.taxAmount).toBe("151.35");
      expect(r.taxRate).toBeUndefined();
      expect(r.lines.map((l) => [l.quantity, l.unitPrice, l.total, l.taxRate])).toEqual([["1", "560.00", "560.00", "21"], ["16", "22.50", "375.00", "9"]]);
      const inv = { id: "i", vendorId: "v", vendorName: r.vendorName, number: r.number, date: r.date, dueDate: r.dueDate, currency: r.currency, lineItems: r.lines.map((l, i) => ({ ...l, id: `l${i}` })), subtotal: r.subtotal, discounts: r.discounts, fees: r.fees, taxAmount: r.taxAmount, taxRate: r.taxRate, total: r.total, paymentStatus: "unpaid" as const, source: "upload" as const, createdAt: 1 };
      const ctx = { today: "2026-12-22", invoices: [inv], contractRates: [], vendor: { id: "v", name: r.vendorName, category: "Other" as const, billing: "variable" as const, monitoring: { enabled: true, notify: true } }, config: DEFAULT_CONFIG };
      const found = taxRule(inv, ctx);
      expect(arithmeticRule(inv, ctx).map((f) => f.title).join()).toContain("quantity × price");
      expect(found.filter((f) => f.id.endsWith("amount"))).toEqual([]);
    });
    it(`applies no single rate when the lines do not name one (${path})`, () => {
      const r = parseText(read(bill(UNMARKED)), "EUR");
      expect(r.taxRate).toBeUndefined();
      expect(r.taxAmount).toBe("151.35");
      expect(r.lines.map((l) => l.quantity)).toEqual(["1", "16"]);
    });
  }
});
