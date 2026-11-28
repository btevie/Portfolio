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

// ───────── OCR digit recovery: never wrong-but-confident ─────────
import { repairByArithmetic } from "../extraction/ocr-arithmetic";
import type { ExtractedInvoice } from "../extraction/types";

describe("OCR arithmetic repair under random single-digit slips", () => {
  const SLIPS: Record<string, string> = { "8": "3", "3": "8", "5": "6", "6": "5", "1": "7", "7": "1", "0": "8" };
  function fresh(r: () => number): ExtractedInvoice {
    const n = 1 + Math.floor(r() * 4);
    const lines = Array.from({ length: n }, (_, i) => {
      const q = 1 + Math.floor(r() * 9), u = new Decimal(1 + r() * 300).toDecimalPlaces(2);
      return { description: `Item ${i}`, quantity: String(q), unitPrice: u.toFixed(2), total: u.times(q).toFixed(2), kind: "item" as const };
    });
    const sub = lines.reduce((a, l) => a.plus(l.total), new Decimal(0));
    const tax = sub.times(0.21).toDecimalPlaces(2);
    return { vendorName: "V", number: "1", date: "2026-05-01", dueDate: "2026-05-31", currency: "EUR", lines, subtotal: sub.toFixed(2), discounts: "0", fees: "0", taxAmount: tax.toFixed(2), total: sub.plus(tax).toFixed(2), lowConfidence: [], method: "ocr" };
  }
  it("wrong-but-confident: 0 across 2000 corrupted invoices, and most slips are recovered", () => {
    const r = rng(7);
    let wrongButConfident = 0, repaired = 0, flagged = 0, tried = 0;
    for (let n = 0; n < 2000; n++) {
      const good = fresh(r);
      const fields: [string, string][] = [["total", good.total], ["tax", good.taxAmount], ...good.lines.map((l, i) => [`l${i}`, l.total] as [string, string])];
      const [which, val] = fields[Math.floor(r() * fields.length)];
      const idx = [...val].map((c, i) => (SLIPS[c] ? i : -1)).filter((i) => i >= 0);
      if (!idx.length) continue;
      const at = idx[Math.floor(r() * idx.length)], bad = val.slice(0, at) + SLIPS[val[at]] + val.slice(at + 1);
      const e: ExtractedInvoice = which === "total" ? { ...good, total: bad } : which === "tax" ? { ...good, taxAmount: bad } : { ...good, lines: good.lines.map((l, i) => (`l${i}` === which ? { ...l, total: bad } : l)) };
      tried++;
      const res = repairByArithmetic(e);
      if (res.status === "repaired") {
        repaired++;
        if (JSON.stringify(res.invoice.lines) !== JSON.stringify(good.lines) || res.invoice.total !== good.total || res.invoice.taxAmount !== good.taxAmount) wrongButConfident++;
      } else if (res.status === "ambiguous") flagged++;
    }
    expect(tried).toBeGreaterThan(1500);
    expect(wrongButConfident).toBe(0);
    expect(repaired + flagged).toBeGreaterThan(tried * 0.5);
  });
});
