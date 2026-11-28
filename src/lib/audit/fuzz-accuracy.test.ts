import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import { auditInvoice } from "./engine";
import { DEFAULT_CONFIG } from "./types";
import { D, str2 } from "./money";
import type { Invoice } from "../types";

// Deterministic PRNG so a failure is reproducible.
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const CURRENCIES: [string, number][] = [["EUR", 2], ["USD", 2], ["JPY", 0], ["BHD", 3]];

function makeInvoice(r: () => number, n: number, overcharge = D(0)): { inv: Invoice; rate: number } {
  const [currency, dp] = CURRENCIES[Math.floor(r() * CURRENCIES.length)];
  const rate = [0, 6, 9, 21][Math.floor(r() * 4)];
  const count = 1 + Math.floor(r() * 4);
  const lines = Array.from({ length: count }, (_, i) => {
    const qty = 1 + Math.floor(r() * 9);
    const unit = new Decimal(1 + r() * 400).toDecimalPlaces(dp);
    const total = unit.times(qty).plus(i === 0 ? overcharge : 0); // overcharge inflates only the stated total, not qty × unit
    return { id: `l${i}`, description: `Service ${i}`, quantity: String(qty), unitPrice: unit.toFixed(dp), total: total.toFixed(dp), kind: "item" as const, taxRate: String(rate) };
  });
  const sub = lines.reduce((a, l) => a.plus(l.total), new Decimal(0));
  const tax = sub.times(rate).div(100).toDecimalPlaces(dp);
  const inv: Invoice = {
    id: `fz-${n}`, vendorId: "v-fz", vendorName: "Fuzz Co", number: `F-${n}`, date: "2026-06-01", dueDate: "2026-07-01", currency,
    lineItems: lines, subtotal: sub.toFixed(dp), discounts: "0", fees: "0", taxAmount: tax.toFixed(dp), taxRate: String(rate), total: sub.plus(tax).toFixed(dp),
    paymentStatus: "unpaid", source: "upload", createdAt: 1_000 + n,
  };
  return { inv, rate };
}
const ctx = (inv: Invoice) => ({ today: "2026-11-28", invoices: [inv], contractRates: [], vendor: undefined, config: DEFAULT_CONFIG });

describe("engine accuracy under random invoices", () => {
  it("never throws, never emits NaN or negative money, and clean bills raise no arithmetic or tax finding", () => {
    const r = rng(42);
    for (let n = 0; n < 400; n++) {
      const { inv } = makeInvoice(r, n);
      const res = auditInvoice(inv, ctx(inv));
      for (const f of res.findings) {
        expect(`${f.title}${f.explanation}${f.expected}${f.actual}${f.difference}`, f.id).not.toMatch(/NaN|Infinity|undefined/);
        expect(D(f.amountAtRisk).gte(0), f.id).toBe(true);
      }
      expect(res.findings.filter((f) => f.ruleId === "arithmetic" || f.ruleId === "tax"), `clean ${inv.currency} bill ${inv.id} total ${inv.total}`).toEqual([]);
    }
  });

  it("an injected line overcharge is caught, and the amount at stake is overcharge plus its tax", () => {
    const r = rng(7);
    let caught = 0, tried = 0;
    for (let n = 0; n < 200; n++) {
      const dp = CURRENCIES[Math.floor(r() * CURRENCIES.length)][1]; // only sizes the overcharge; the bill picks its own currency
      const over = new Decimal(5 + Math.floor(r() * 50)).times(new Decimal(10).pow(dp === 0 ? 1 : 0)); // clearly above rounding noise
      // Same seed per case, so the clean bill and the overcharged bill share every other figure; the currency is read back from the bill itself.
      const { inv } = makeInvoice(rng(1000 + n), n, over);
      tried++;
      const res = auditInvoice(inv, ctx(inv));
      const hit = res.findings.find((f) => f.ruleId === "arithmetic");
      if (!hit) continue;
      caught++;
      const rateUsed = D(inv.lineItems[0].taxRate);
      const dpUsed = CURRENCIES.find(([c]) => c === inv.currency)![1];
      // Both are rounded to the currency's own decimals, so allow the smallest unit of that currency.
      const expected = over.times(D(1).plus(rateUsed.div(100)));
      const tol = new Decimal(10).pow(-dpUsed).times(2);
      expect(D(hit.amountAtRisk).minus(expected).abs().lte(tol), `${inv.currency} over ${over} rate ${rateUsed}: got ${hit.amountAtRisk}, expected ${str2(expected)}`).toBe(true);
    }
    expect(caught / tried).toBeGreaterThan(0.95);
  });
});
