import { describe, expect, it } from "vitest";
import { applyDualPass, carryoverCheck, decimalShiftFlags, dualPassAgreement, extractCarry } from "../extraction/ocr-guards";
import type { ExtractedInvoice } from "../extraction/types";
import type { Invoice, InvoiceLineItem } from "../types";
import { ScaledSum, hamilton, parseExact, sumProducts } from "./alloc";
import { fxLegs, settlementConservation } from "./fx-conservation";
import { mulMinor } from "./minor";
import { classifyDrift, fourWay } from "./residuals";

const B = (n: number) => BigInt(n);
/** Small seeded generator: the same sequence every run, so a failure is reproducible. */
const rng = (seed: number) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const line = (id: string, quantity: string, unitPrice: string, total: string, extra: Partial<InvoiceLineItem> = {}): InvoiceLineItem => ({ id, description: id, quantity, unitPrice, total, kind: "item", ...extra });
const bill = (lines: InvoiceLineItem[], over: Partial<Invoice> = {}): Invoice => {
  const sub = lines.reduce((a, l) => a + Number(l.total.replace(".", "")), 0);
  return { id: "a", vendorId: "v", vendorName: "Acme", number: "A-1", date: "2026-11-01", dueDate: "2026-11-15", currency: "EUR", lineItems: lines, subtotal: (sub / 100).toFixed(2), discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: (sub / 100).toFixed(2), paymentStatus: "unpaid", source: "upload", extraction: "csv", createdAt: 1, ...over };
};

describe("exact parsing and accumulation", () => {
  it("reads plain decimals only", () => {
    expect(parseExact("1.250")).toEqual({ n: B(1250), scale: 3 });
    expect(parseExact("-0.5")).toEqual({ n: B(-5), scale: 1 });
    for (const bad of ["", "1e3", "1,5", "NaN", "- 2", "0x10", ".5", "5.", "Infinity"]) expect(parseExact(bad)).toBeNull();
  });
  it("rounds a sum of fractional unit rates once, not once per line", () => {
    const pairs: [string, string][] = [["3", "0.004"], ["3", "0.004"], ["3", "0.004"]];
    expect(sumProducts(pairs, "EUR")).toBe(B(4)); // 0.036 -> 0.04
    expect(pairs.reduce((a, [q, u]) => a + mulMinor(q, u, "EUR"), B(0))).toBe(B(3)); // 0.01 each -> 0.03: the drift a per-line pipeline would invent
  });
  it("works in 0-, 2- and 3-decimal currencies", () => {
    expect(sumProducts([["1.5", "1"], ["1.5", "1"]], "JPY")).toBe(B(3)); // each line alone would round to 2: 4
    expect(sumProducts([["1.005", "1"]], "EUR")).toBe(B(101));
    expect(sumProducts([["3", "0.0005"]], "KWD")).toBe(B(2)); // 0.0015 -> 0.002
    expect(sumProducts([["-3", "0.0005"]], "KWD")).toBe(B(-2)); // half away from zero, mirrored for credits
  });
  it("refuses a sum with an unreadable factor", () => {
    expect(sumProducts([["2", "1e3"]], "EUR")).toBeNull();
    expect(new ScaledSum().add("abc")).toBe(false);
  });
  it("is order-independent (property)", () => {
    const r = rng(7);
    for (let n = 0; n < 200; n++) {
      const pairs: [string, string][] = Array.from({ length: 2 + Math.floor(r() * 6) }, () => [String(Math.floor(r() * 50) - 10), (r() * 5).toFixed(4)]);
      const shuffled = [...pairs].sort(() => r() - 0.5);
      for (const cur of ["JPY", "EUR", "KWD"]) expect(sumProducts(shuffled, cur)).toBe(sumProducts(pairs, cur));
    }
  });
});

describe("Hamilton allocation", () => {
  it("splits an indivisible amount by largest remainder, stably", () => {
    expect(hamilton(B(100), [B(1), B(1), B(1)])).toEqual([B(34), B(33), B(33)]);
    expect(hamilton(B(-100), [B(1), B(1), B(1)])).toEqual([B(-34), B(-33), B(-33)]);
    expect(hamilton(B(1), [B(5), B(5)])).toEqual([B(1), B(0)]); // tie: earlier line
    expect(hamilton(B(1), [B(1), B(9)])).toEqual([B(0), B(1)]);
  });
  it("gives a credit line weight by size, and handles zero amounts", () => {
    expect(hamilton(B(10), [B(100), B(-300)])).toEqual([B(2), B(8)]); // 2.5 and 7.5: the tie goes to the larger weight
    expect(hamilton(B(0), [B(0), B(0)])).toEqual([B(0), B(0)]);
    expect(hamilton(B(5), [B(0), B(0)])).toBeNull();
    expect(hamilton(B(5), [])).toBeNull();
  });
  it("always adds up to the whole, within one unit of the exact share (property)", () => {
    const r = rng(42);
    for (let n = 0; n < 500; n++) {
      const k = 1 + Math.floor(r() * 8), w = Array.from({ length: k }, () => B(Math.floor(r() * 100000) - 20000));
      const total = B(Math.floor(r() * 2_000_000) - 1_000_000), sum = w.reduce((a, x) => a + (x < 0 ? -x : x), B(0));
      const out = hamilton(total, w);
      if (sum === B(0)) { expect(out).toEqual(total === B(0) ? w.map(() => B(0)) : null); continue; }
      expect(out!.reduce((a, x) => a + x, B(0))).toBe(total);
      w.forEach((x, i) => {
        const exact = Number(total) * Number(x < 0 ? -x : x) / Number(sum);
        expect(Math.abs(Number(out![i]) - exact)).toBeLessThan(1);
      });
    }
  });
});

describe("four-way residuals", () => {
  it("is exact for a clean bill, including a negative credit line", () => {
    const f = fourWay(bill([line("a", "1", "10.00", "10.00"), line("c", "1", "-2.00", "-2.00")]))!;
    expect([f.line.cause, f.subtotal.cause, f.grand.cause, f.verdict, f.gap]).toEqual(["exact", "exact", "exact", "exact", "0.00"]);
  });
  it("calls a one-cent line difference rounding in 0-, 2- and 3-decimal currencies", () => {
    expect(fourWay(bill([line("a", "3", "0.335", "1.00")]))!.verdict).toBe("rounding"); // 1.005 -> 1.01 vs 1.00
    const jpy = fourWay(bill([line("a", "3", "33.5", "100")], { currency: "JPY", subtotal: "100", total: "100", discounts: "0", fees: "0", taxAmount: "0" }))!;
    expect([jpy.line.amount, jpy.verdict]).toEqual(["-1", "rounding"]);
    const kwd = fourWay(bill([line("a", "3", "0.3335", "1.000")], { currency: "KWD", subtotal: "1.000", total: "1.000", discounts: "0.000", fees: "0.000", taxAmount: "0.000" }))!;
    expect([kwd.line.amount, kwd.verdict]).toEqual(["-0.001", "rounding"]);
  });
  it("names a bigger line difference as an overcharge, and a lower one as an undercharge", () => {
    const over = fourWay(bill([line("a", "3", "0.335", "1.50")]))!;
    expect([over.line.cause, over.verdict]).toEqual(["overcharge", "real_difference"]);
    expect(fourWay(bill([line("a", "2", "5.00", "9.00")]))!.line.cause).toBe("undercharge");
  });
  it("separates systematic one-way drift from honest rounding", () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => line(`l${i}`, "1", "1.004", "1.01"));
    expect(fourWay(bill(lines(10)))!.line.drift.verdict).toBe("systematic_bias");
    expect(fourWay(bill(lines(10)))!.verdict).toBe("systematic_bias");
    expect(fourWay(bill(lines(3)))!.verdict).toBe("rounding"); // too few events to call it a pattern
    expect(classifyDrift([B(1), B(-1), B(1), B(-1), B(1), B(-1), B(1), B(-1)], "EUR").verdict).toBe("rounding");
    expect(classifyDrift([], "EUR").verdict).toBe("none");
  });
  it("accepts tax anywhere between the two honest rounding methods, and flags the rest", () => {
    const three = [line("a", "1", "1.07", "1.07", { taxRate: "21" }), line("b", "1", "1.07", "1.07", { taxRate: "21" }), line("c", "1", "1.07", "1.07", { taxRate: "21" })];
    const taxed = (tax: string, total: string) => fourWay(bill(three, { taxAmount: tax, total }))!; // group: 0.67, per line: 0.66
    expect(taxed("0.67", "3.88").tax.cause).toBe("exact");
    expect([taxed("0.66", "3.87").tax.cause, taxed("0.66", "3.87").verdict]).toEqual(["rounding", "rounding"]);
    expect(taxed("0.70", "3.91").tax.cause).toBe("overcharge");
    expect(taxed("0.60", "3.81").tax.cause).toBe("undercharge");
  });
  it("splits a gap into parts that add up to it", () => {
    const f = fourWay(bill([line("a", "2", "5.00", "10.00", { taxRate: "21" })], { subtotal: "11.00", taxAmount: "2.40", total: "14.00" }))!;
    const cents = (v: string) => Math.round(Number(v) * 100);
    expect(cents(f.line.amount) + cents(f.subtotal.amount) + cents(f.fee) + cents(f.tax.amount) + cents(f.grand.amount)).toBe(cents(f.gap));
    expect(f.verdict).toBe("real_difference");
  });
  it("says nothing was checked when a tax rate is missing", () => {
    expect(fourWay(bill([line("a", "1", "10.00", "10.00")], { taxAmount: "2.00", total: "12.00" }))!.tax.cause).toBe("unchecked");
  });
});

describe("FX legs and settlement conservation", () => {
  const base = { from: "USD", to: "EUR", billed: "100.00", expected: "90.00", quotedRate: "0.90", invoiceDateRate: "0.92", settledRate: "0.95" };
  it("keeps the three rates apart and the parts add up to the whole", () => {
    const l = fxLegs(base)!;
    expect([l.principalQuoted, l.principalInvoice, l.principalSettled]).toEqual(["90.00", "92.00", "95.00"]);
    expect([l.priceEffect, l.quoteToInvoiceFx, l.invoiceToSettledFx, l.totalGap]).toEqual(["9.00", "2.00", "3.00", "14.00"]);
  });
  it("adds up whatever the rates are (property)", () => {
    const r = rng(9);
    for (let n = 0; n < 300; n++) {
      const rate = () => (0.3 + r() * 2).toFixed(1 + Math.floor(r() * 6)), billed = (r() * 5000).toFixed(Math.floor(r() * 4));
      for (const to of ["JPY", "EUR", "KWD"]) {
        const l = fxLegs({ from: "USD", to, billed, expected: (Number(billed) * 0.9).toFixed(3), quotedRate: rate(), invoiceDateRate: rate(), settledRate: rate() })!;
        const c = (v: string) => Math.round(Number(v) * 10 ** (to === "JPY" ? 0 : to === "KWD" ? 3 : 2));
        expect(c(l.priceEffect) + c(l.quoteToInvoiceFx) + c(l.invoiceToSettledFx)).toBe(c(l.totalGap));
      }
    }
  });
  it("without a quote the middle leg is zero", () => expect(fxLegs({ ...base, quotedRate: undefined })!.quoteToInvoiceFx).toBe("0.00"));
  it("keeps fees out of the principal and shows what is unexplained", () => {
    const ok = fxLegs({ ...base, debited: "96.50", fees: { intermediary: "1.00", fxMargin: "0.50" } })!;
    expect([ok.principalSettled, ok.fees, ok.impliedFees, ok.unexplainedFees]).toEqual(["95.00", "1.50", "1.50", "0.00"]);
    expect(fxLegs({ ...base, debited: "97.00", fees: { intermediary: "1.00", fxMargin: "0.50" } })!.unexplainedFees).toBe("0.50");
    expect(fxLegs({ ...base, debited: "94.00" })!.violations).toContain("debited_below_principal");
  });
  it("names impossible inputs", () => {
    expect(fxLegs({ ...base, quotedDate: "2026-11-05", invoiceDate: "2026-11-01", settledDate: "2026-10-30" })!.violations).toEqual(["quote_after_invoice", "invoice_after_settlement", "quote_after_settlement"]);
    expect(fxLegs({ ...base, fees: { other: "-1.00" } })!.violations).toContain("fee_not_a_non_negative_amount");
    expect(fxLegs({ ...base, from: "EUR", to: "EUR" })!.violations).toContain("same_currency_rate_not_one");
    expect(fxLegs({ ...base, settledRate: "0" })).toBeNull();
    expect(fxLegs({ ...base, billed: "1e3" })).toBeNull();
  });
  it("conserves total = paid + credited + written off + open", () => {
    expect(settlementConservation({ currency: "EUR", total: "100.00", paid: "60.00", credited: "30.00", writtenOff: "5.00" })).toMatchObject({ ok: true, open: "5.00" });
    expect(settlementConservation({ currency: "JPY", total: "1000", paid: "1000" })).toMatchObject({ ok: true, open: "0" });
    expect(settlementConservation({ currency: "KWD", total: "1.000", paid: "1.001" })).toMatchObject({ ok: false, excess: "0.001", violations: ["overpaid"] });
    expect(settlementConservation({ currency: "EUR", total: "100.00", credited: "120.00" }).violations).toEqual(["credit_exceeds_total"]);
    expect(settlementConservation({ currency: "EUR", total: "100.00", paid: "90.00", writtenOff: "20.00" }).violations).toEqual(["write_off_exceeds_remainder"]);
    expect(settlementConservation({ currency: "EUR", total: "100.00", paid: "-5.00" }).violations).toEqual(["negative_component"]);
    expect(settlementConservation({ currency: "EUR", total: "x" }).violations).toEqual(["unreadable"]);
  });
  it("treats a credit note's parts as negative and never lets them pass the total", () => {
    expect(settlementConservation({ currency: "EUR", total: "-50.00", paid: "-20.00" })).toMatchObject({ ok: true, open: "-30.00" });
    expect(settlementConservation({ currency: "EUR", total: "-50.00", paid: "-60.00" }).ok).toBe(false);
  });
  it("never opens a bill past its total (property)", () => {
    const r = rng(3);
    for (let n = 0; n < 300; n++) {
      const t = Math.floor(r() * 100000), p = Math.floor(r() * t * 1.2), c = Math.floor(r() * t * 0.5), w = Math.floor(r() * 5000);
      const res = settlementConservation({ currency: "EUR", total: (t / 100).toFixed(2), paid: (p / 100).toFixed(2), credited: (c / 100).toFixed(2), writtenOff: (w / 100).toFixed(2) });
      const open = t - p - c - w;
      expect(Math.round(Number(res.open) * 100)).toBe(Math.max(0, open));
      expect(res.ok).toBe(open >= 0 && c <= t && p + c <= t && res.violations.length === 0);
    }
  });
});

describe("OCR numeric guardrails", () => {
  const L = (quantity: string, unitPrice: string, total: string) => ({ quantity, unitPrice, total });
  it("leaves balanced and one-cent-off lines alone", () => {
    expect(decimalShiftFlags([L("2", "12.70", "25.40"), L("3", "0.335", "1.00")], "EUR")).toEqual([]);
    expect(decimalShiftFlags([L("3", "33.5", "100")], "JPY")).toEqual([]);
  });
  it("is honest when a decimal slip could be in either column, and decisive when the subtotal says which", () => {
    const lines = [L("2", "12.70", "254.00"), L("1", "10.00", "10.00")];
    const open = decimalShiftFlags(lines, "EUR");
    expect([open.length, open[0].kind, open[0].suggested]).toEqual([1, "decimal_shift", undefined]);
    expect(decimalShiftFlags(lines, "EUR", { subtotal: "35.40" })[0]).toMatchObject({ field: "total", suggested: "25.4" });
    const stated = decimalShiftFlags(lines, "EUR", { subtotal: "264.00" });
    expect([stated.length, stated[0].field === "total", stated[0].suggested]).toEqual([1, false, undefined]); // price or quantity: still two fixes fit, so none is offered
  });
  it("finds shifts in 0- and 3-decimal currencies", () => {
    expect(decimalShiftFlags([L("3", "1200", "360")], "JPY", { subtotal: "3600" })[0]).toMatchObject({ field: "total", suggested: "3600" });
    expect(decimalShiftFlags([L("2", "1.250", "25.000")], "KWD", { subtotal: "2.500" })[0]).toMatchObject({ field: "total", suggested: "2.5" });
  });
  it("catches a total column read one row off", () => {
    const f = decimalShiftFlags([L("2", "5.00", "30.00"), L("3", "10.00", "10.00")], "EUR");
    expect(f.map((x) => x.kind)).toEqual(["column_misalignment"]);
  });
  it("flags a document total that is a decimal slip of the parts", () => {
    expect(decimalShiftFlags([], "EUR", { total: "1210.00", expectedTotal: "121.00" })[0]).toMatchObject({ line: null, suggested: "121" });
    expect(decimalShiftFlags([], "EUR", { total: "121.00", expectedTotal: "121.01" })).toEqual([]);
  });
  it("checks brought-forward and carried-forward across pages", () => {
    const pages = [{ lineTotals: ["10.00", "20.00"], carriedForward: "30.00" }, { lineTotals: ["5.00", "-2.50"], broughtForward: "30.00", carriedForward: "32.50" }, { lineTotals: ["7.50"], broughtForward: "32.50" }];
    expect(carryoverCheck(pages, "EUR", "40.00")).toEqual({ ok: true, issues: [], sum: "40.00" });
    const slip = carryoverCheck([pages[0], { ...pages[1], broughtForward: "33.00" }, pages[2]], "EUR", "40.00");
    expect(slip.issues.map((i) => [i.page, i.kind, i.expected, i.stated])).toEqual([[2, "brought_forward", "30.00", "33.00"]]);
    expect(carryoverCheck([pages[0], { ...pages[1], carriedForward: "35.00" }], "EUR").issues[0]).toMatchObject({ page: 2, kind: "carried_forward", expected: "32.50" });
    expect(carryoverCheck(pages, "EUR", "41.00").issues).toEqual([{ page: 3, kind: "subtotal", expected: "40.00", stated: "41.00" }]);
    expect(carryoverCheck([{ lineTotals: ["1.00"], broughtForward: "5.00" }], "EUR").issues[0].kind).toBe("first_page_brought_forward");
    expect(carryoverCheck([{ lineTotals: ["1x"] }], "EUR").issues[0].kind).toBe("unreadable");
  });
  it("reads carry figures printed on a page, in either number style", () => {
    expect(extractCarry("Item  1.00\nCarried forward  1,234.50", "us")).toEqual({ broughtForward: undefined, carriedForward: "1234.50" });
    expect(extractCarry("Übertrag von Seite 1: 1.234,50\nPosten 5,00\nÜbertrag auf Seite 3 1.239,50", "eu")).toEqual({ broughtForward: "1234.50", carriedForward: "1239.50" });
    expect(extractCarry("nothing here")).toEqual({ broughtForward: undefined, carriedForward: undefined });
  });

  const read = (over: Partial<ExtractedInvoice> = {}): ExtractedInvoice => ({ vendorName: "A", number: "1", date: "2026-11-01", dueDate: "", currency: "EUR", lines: [{ description: "x", quantity: "2", unitPrice: "5.00", total: "10.00", kind: "item" }], subtotal: "10.00", discounts: "0", fees: "0", taxAmount: "2.10", total: "12.10", lowConfidence: [], method: "ocr", ...over });
  it("compares two reads by value, not by spelling", () => {
    expect(dualPassAgreement(read(), read({ discounts: "0.00", fees: "0.000", lines: [{ description: "y", quantity: "2.0", unitPrice: "5", total: "10", kind: "item" }] })).status).toBe("agree");
  });
  it("sends any numeric disagreement to review and keeps the figures", () => {
    const a = read(), b = read({ total: "12.11", lines: [{ description: "x", quantity: "2", unitPrice: "5.00", total: "10.10", kind: "item" }] });
    const r = dualPassAgreement(a, b);
    expect([r.status, r.disagreements.map((d) => d.field)]).toEqual(["needs_review", ["total", "lines[0].total"]]);
    const out = applyDualPass(a, b);
    expect([out.total, out.lines, out.lowConfidence]).toEqual([a.total, a.lines, ["total"]]);
    expect(out.notes?.[0]).toMatch(/^needs_review: .*total, lines\[0\]\.total/);
    expect(applyDualPass(a, read())).toBe(a);
  });
  it("treats a differing line count, currency or an unread figure as a disagreement", () => {
    expect(dualPassAgreement(read(), read({ lines: [] })).disagreements[0].field).toBe("lines");
    expect(dualPassAgreement(read(), read({ currency: "USD" })).status).toBe("needs_review");
    expect(dualPassAgreement(read(), read({ taxAmount: "" })).status).toBe("needs_review");
    expect(dualPassAgreement(read({ fees: "" }), read({ fees: "0.00" })).status).toBe("agree"); // an unprinted figure is zero in both
    expect(dualPassAgreement(read({ taxAmount: "n/a" }), read({ taxAmount: "n/a" })).status).toBe("agree");
  });
});

describe("wiring", () => {
  it("raises one review finding for a bill whose lines all round the same way", async () => {
    const { invoiceBiasFindings } = await import("../audit/residual-bias");
    const lines = Array.from({ length: 10 }, (_, i) => line(`l${i}`, "1", "1.004", "1.01"));
    const f = invoiceBiasFindings(bill(lines));
    expect([f.length, f[0].classification, f[0].amountAtRisk]).toEqual([1, "REVIEW_NEEDED", "0.10"]);
    expect(invoiceBiasFindings(bill(lines.slice(0, 3)))).toEqual([]);
  });
  it("notes a decimal slip read from a photo, without changing a figure", async () => {
    const { decimalShiftFlags } = await import("../extraction/ocr-guards");
    const f = decimalShiftFlags([{ quantity: "2", unitPrice: "12.70", total: "254.00" }, { quantity: "1", unitPrice: "10.00", total: "10.00" }], "EUR", { subtotal: "35.40" });
    expect(f[0].detail).toMatch(/Line 1/);
  });
});
