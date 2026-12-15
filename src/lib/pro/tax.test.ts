import { describe, expect, it } from "vitest";
import { allocate, compareToStated, computeTax, roundDiv, taxLabel, validateTaxRate } from "./tax";

const base = { currency: "EUR", mode: "exclusive" as const, discountOrder: "before_tax" as const, defaultRate: "21" };
const L = (id: string, quantity: string, unitPrice: string, rate?: string) => ({ id, quantity, unitPrice, ...(rate ? { rate } : {}) });

describe("rounding helpers", () => {
  it("rounds half away from zero, both signs", () => { expect(roundDiv(BigInt(5), BigInt(2))).toBe(BigInt(3)); expect(roundDiv(BigInt(-5), BigInt(2))).toBe(BigInt(-3)); expect(roundDiv(BigInt(4), BigInt(3))).toBe(BigInt(1)); });
  it("allocates to the cent with no leftover", () => {
    const parts = allocate(BigInt(1000), [BigInt(10000), BigInt(10000), BigInt(10000)]);
    expect(parts.map(String)).toEqual(["334", "333", "333"]);
    expect(allocate(BigInt(7), [BigInt(1), BigInt(2), BigInt(4)]).reduce((a, b) => a + b, BigInt(0))).toBe(BigInt(7));
    expect(allocate(BigInt(5), [BigInt(0), BigInt(0)]).map(String)).toEqual(["0", "0"]);
  });
});

describe("tax-exclusive prices", () => {
  it("adds tax to the net, rounded once", () => {
    const r = computeTax({ ...base, lines: [L("a", "3", "33.33")] });
    expect(r).toMatchObject({ net: "99.99", tax: "21.00", total: "120.99", selfAssessed: "0.00" });
  });
  it("discount before tax lowers the taxable base", () => {
    const r = computeTax({ ...base, discount: "15", lines: [L("a", "1", "100"), L("b", "1", "50")] });
    expect(r.lines.map((l) => l.discount)).toEqual(["10.00", "5.00"]);
    expect(r).toMatchObject({ net: "135.00", tax: "28.35", total: "163.35" });
  });
  it("discount after tax leaves tax on the full amount", () => {
    const r = computeTax({ ...base, discountOrder: "after_tax", discount: "15", lines: [L("a", "1", "100"), L("b", "1", "50")] });
    expect(r).toMatchObject({ net: "150.00", tax: "31.50", total: "166.50" });
  });
  it("mixed rates are grouped and the parts add up to the total", () => {
    const r = computeTax({ ...base, lines: [L("a", "1", "100.00", "21"), L("b", "1", "10.00", "9"), L("c", "1", "20.00", "9")] });
    expect(r.groups).toEqual([{ rate: "21", base: "100.00", tax: "21.00" }, { rate: "9", base: "30.00", tax: "2.70" }]);
    expect(r.total).toBe("153.70");
    expect(r.lines.reduce((a, l) => a + Number(l.tax) * 100, 0)).toBe(2370);
  });
  it("per-rate and per-line rounding differ exactly where expected", () => {
    const lines = [L("a", "1", "0.50"), L("b", "1", "0.50"), L("c", "1", "0.50")];
    expect(computeTax({ ...base, defaultRate: "5", lines }).tax).toBe("0.08");
    expect(computeTax({ ...base, defaultRate: "5", lines, rounding: "per_line" }).tax).toBe("0.09");
  });
  it("whole-unit currencies need no decimals", () => {
    expect(computeTax({ ...base, currency: "JPY", defaultRate: "10", lines: [L("a", "3", "333")] })).toMatchObject({ net: "999", tax: "100", total: "1099" });
  });
});

describe("tax-inclusive prices", () => {
  it("extracts tax from the gross", () => {
    expect(computeTax({ ...base, mode: "inclusive", lines: [L("a", "1", "121.00")] })).toMatchObject({ net: "100.00", tax: "21.00", total: "121.00" });
    expect(computeTax({ ...base, mode: "inclusive", lines: [L("a", "1", "99.99")] })).toMatchObject({ net: "82.64", tax: "17.35", total: "99.99" });
  });
  it("net + tax always equals the gross, whatever the rounding", () => {
    for (const price of ["0.01", "0.99", "1.23", "19.99", "1234.56"]) {
      const r = computeTax({ ...base, mode: "inclusive", lines: [L("a", "1", price)] });
      expect(Number(r.net) * 100 + Number(r.tax) * 100).toBeCloseTo(Number(price) * 100, 6);
    }
  });
  it("a before-tax discount comes off the gross, an after-tax one off the payable", () => {
    expect(computeTax({ ...base, mode: "inclusive", discount: "21", lines: [L("a", "1", "121")] })).toMatchObject({ net: "82.64", tax: "17.36", total: "100.00" });
    expect(computeTax({ ...base, mode: "inclusive", discountOrder: "after_tax", discount: "21", lines: [L("a", "1", "121")] })).toMatchObject({ tax: "21.00", total: "100.00" });
  });
});

describe("reverse charge", () => {
  it("bills no tax and reports what the buyer self-assesses", () => {
    const r = computeTax({ ...base, reverseCharge: true, lines: [L("a", "1", "100"), L("b", "1", "50")] });
    expect(r).toMatchObject({ net: "150.00", tax: "0.00", total: "150.00", selfAssessed: "31.50" });
    expect(r.lines.every((l) => l.tax === "0.00")).toBe(true);
  });
});

describe("input problems are reported, not guessed", () => {
  it("flags a missing rate and an oversize discount", () => {
    const r = computeTax({ currency: "EUR", mode: "exclusive", discountOrder: "before_tax", discount: "500", lines: [L("a", "1", "100")] });
    expect(r.errors.length).toBe(2);
    expect(r.total).toBe("100.00");
  });
});

describe("rate validation", () => {
  it("knows standard, reduced, zero and odd rates", () => {
    expect(validateTaxRate("NL", "21")).toMatchObject({ ok: true, kind: "standard", label: "BTW" });
    expect(validateTaxRate("NL", "9.0")).toMatchObject({ ok: true, kind: "reduced" });
    expect(validateTaxRate("NL", "0")).toMatchObject({ ok: true, kind: "zero" });
    expect(validateTaxRate("NL", "19")).toMatchObject({ ok: false, kind: "unusual" });
    expect(validateTaxRate("AU", "10")).toMatchObject({ ok: true, kind: "standard", label: "GST" });
    expect(validateTaxRate("ZZ", "12")).toMatchObject({ ok: false, kind: "unknown_country" });
    expect(validateTaxRate("NL", "abc").ok).toBe(false);
    expect(taxLabel("de")).toBe("MwSt");
  });
  it("rates the person confirmed replace the table", () => { expect(validateTaxRate("NL", "22", ["22", "9"])).toMatchObject({ ok: true, kind: "standard" }); });
});

describe("compare to the stated figures", () => {
  it("shows the delta to the minor unit and allows rounding slack", () => {
    const r = computeTax({ ...base, lines: [L("a", "3", "33.33")] });
    const ok = compareToStated(r, { tax: "21.01", total: "121.00", currency: "EUR" });
    expect(ok.tax).toMatchObject({ delta: "0.01", within: true });
    const off = compareToStated(r, { tax: "25.00", total: "124.99", currency: "EUR" });
    expect(off.tax).toMatchObject({ delta: "4.00", within: false });
    expect(off.total.within).toBe(false);
  });
});
