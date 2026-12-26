import { describe, expect, it } from "vitest";
import { fixLine, mergeLines, previewLines, splitLine } from "./line-edit";
import { bill, line } from "./fixtures";

const AT = "2026-12-01";
const inv = () => bill({
  id: "i1", subtotal: "250.00", taxAmount: "52.50", taxRate: "21", total: "302.50",
  lineItems: [line("Consulting 5h", "5", "40.00", "200.00", { id: "a", taxRate: "21" }), line("Travel", "1", "50.00", "50.00", { id: "b", taxRate: "21" })],
});
const must = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => { if (!r.ok) throw new Error((r as unknown as { error: string }).error); return r as Extract<T, { ok: true }>; };

describe("split", () => {
  it("splits into parts that add up to the original to the cent", () => {
    const r = must(splitLine(inv(), "a", [{ description: "Consulting day 1", quantity: "2", unitPrice: "40.00" }, { description: "Consulting day 2", quantity: "3", unitPrice: "40.00" }], AT));
    expect(r.invoice.lineItems.map((l) => [l.id, l.description, l.quantity, l.unitPrice, l.total])).toEqual([
      ["a.1", "Consulting day 1", "2", "40.00", "80.00"], ["a.2", "Consulting day 2", "3", "40.00", "120.00"], ["b", "Travel", "1", "50.00", "50.00"]]);
    expect(r.invoice.lineItems[0].taxRate).toBe("21");
    expect(r.invoice.edits?.["lines:split:a"]).toMatchObject({ to: "2 lines" });
  });
  it("refuses parts that do not add up, naming the exact gap", () => {
    const r = splitLine(inv(), "a", [{ description: "x", total: "100.01" }, { description: "y", total: "100.00" }], AT);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("0.01 too much") });
    expect(splitLine(inv(), "a", [{ description: "x", total: "99.99" }, { description: "y", total: "100.00" }], AT)).toMatchObject({ ok: false, error: expect.stringContaining("short") });
  });
  it("lets the last part take the remainder, with an exact unit price", () => {
    const r = must(splitLine(inv(), "a", [{ description: "Part", total: "66.67", quantity: "3" }, { description: "Rest" }], AT, undefined, { lastTakesRest: true }));
    expect(r.invoice.lineItems[0]).toMatchObject({ quantity: "3", total: "66.67", unitPrice: "22.2233" });
    expect(r.invoice.lineItems[1].total).toBe("133.33");
  });
  it("needs a description and two parts, and a real line", () => {
    expect(splitLine(inv(), "a", [{ description: "x", total: "200" }], AT)).toMatchObject({ ok: false });
    expect(splitLine(inv(), "a", [{ description: " ", total: "100" }, { description: "y", total: "100" }], AT)).toMatchObject({ ok: false });
    expect(splitLine(inv(), "zz", [{ description: "x", total: "1" }, { description: "y", total: "1" }], AT)).toMatchObject({ ok: false });
    expect(splitLine(inv(), "a", [{ description: "x", total: "-5" }, { description: "y", total: "205" }], AT)).toMatchObject({ ok: false });
  });
  it("whole-unit currencies split in whole units", () => {
    const j = bill({ currency: "JPY", lineItems: [line("A", "1", "1000", "1000", { id: "a" })], subtotal: "1000", total: "1000" });
    const r = must(splitLine(j, "a", [{ description: "x", total: "333" }, { description: "y" }], AT, undefined, { lastTakesRest: true }));
    expect(r.invoice.lineItems.map((l) => l.total)).toEqual(["333", "667"]);
  });
});

describe("merge", () => {
  it("adds totals, joins descriptions and sums quantities at one price", () => {
    const base = inv();
    const two = { ...base, lineItems: [...base.lineItems, line("Consulting 5h", "5", "40.00", "200.00", { id: "c", taxRate: "21" })] };
    const r = must(mergeLines(two, ["a", "c"], AT));
    expect(r.invoice.lineItems.map((l) => [l.id, l.description, l.quantity, l.unitPrice, l.total])).toEqual([["a", "Consulting 5h", "10", "40.00", "400.00"], ["b", "Travel", "1", "50.00", "50.00"]]);
  });
  it("combines a multi-line description and different prices into one priced line", () => {
    const x = bill({ lineItems: [line("Hosting", "1", "10.10", "10.10", { id: "a" }), line("(March, EU region)", "1", "5.05", "5.05", { id: "b" })] });
    const r = must(mergeLines(x, ["a", "b"], AT));
    expect(r.invoice.lineItems).toHaveLength(1);
    expect(r.invoice.lineItems[0]).toMatchObject({ description: "Hosting (March, EU region)", quantity: "1", unitPrice: "15.15", total: "15.15" });
  });
  it("refuses an item with a fee, different tax rates, one line, or an unknown line", () => {
    const x = bill({ lineItems: [line("A", "1", "1", "1", { id: "a", taxRate: "21" }), line("B", "1", "1", "1", { id: "b", taxRate: "9" }), line("F", "1", "1", "1", { id: "f", kind: "fee", taxRate: "21" })] });
    expect(mergeLines(x, ["a", "b"], AT)).toMatchObject({ ok: false, error: expect.stringMatching(/tax rates/) });
    expect(mergeLines(x, ["a", "f"], AT)).toMatchObject({ ok: false, error: expect.stringMatching(/fee/) });
    expect(mergeLines(x, ["a"], AT)).toMatchObject({ ok: false });
    expect(mergeLines(x, ["a", "nope"], AT)).toMatchObject({ ok: false });
  });
  it("merge then split returns to the same total", () => {
    const m = must(mergeLines(inv(), ["a", "b"], AT));
    expect(m.invoice.lineItems[0].total).toBe("250.00");
    const s = must(splitLine(m.invoice, "a", [{ description: "p", total: "100.00" }, { description: "q" }], AT, undefined, { lastTakesRest: true }));
    expect(s.invoice.lineItems.reduce((a, l) => a + Number(l.total) * 100, 0)).toBe(25000);
  });
});

describe("fix", () => {
  it("re-prices a line from a corrected quantity and remembers what the reader had", () => {
    const r = must(fixLine(inv(), "a", { quantity: "6" }, AT));
    expect(r.invoice.lineItems[0]).toMatchObject({ quantity: "6", unitPrice: "40.00", total: "240.00" });
    expect(r.invoice.edits?.["line:a:quantity"]).toEqual({ from: "5", to: "6", at: AT });
    expect(r.invoice.edits?.["line:a:total"]).toEqual({ from: "200.00", to: "240.00", at: AT });
  });
  it("a stated total wins over qty × price", () => {
    const r = must(fixLine(inv(), "a", { total: "199.99" }, AT));
    expect(r.invoice.lineItems[0].total).toBe("199.99");
    expect(previewLines(r.invoice).rows[0].slip).toBe("-0.01");
  });
  it("putting the original value back clears the marker", () => {
    const a = must(fixLine(inv(), "a", { quantity: "6" }, AT));
    const b = must(fixLine(a.invoice, "a", { quantity: "5" }, AT));
    expect(b.invoice.edits).toBeUndefined();
    expect(b.invoice.lineItems[0].total).toBe("200.00");
  });
  it("corrects description, kind and tax rate; rejects nonsense", () => {
    const r = must(fixLine(inv(), "b", { description: "Travel costs", kind: "fee", taxRate: "9" }, AT));
    expect(r.invoice.lineItems[1]).toMatchObject({ description: "Travel costs", kind: "fee", taxRate: "9" });
    expect(must(fixLine(r.invoice, "b", { taxRate: "" }, AT)).invoice.lineItems[1].taxRate).toBeUndefined();
    expect(fixLine(inv(), "a", { quantity: "-1" }, AT)).toMatchObject({ ok: false });
    expect(fixLine(inv(), "a", { unitPrice: "abc" }, AT)).toMatchObject({ ok: false });
    expect(fixLine(inv(), "a", { taxRate: "150" }, AT)).toMatchObject({ ok: false });
    expect(fixLine(inv(), "a", { description: "  " }, AT)).toMatchObject({ ok: false });
    expect(fixLine(inv(), "zz", {}, AT)).toMatchObject({ ok: false });
    expect(fixLine(inv(), "a", {}, AT).ok).toBe(true);
  });
});

describe("live recalculation", () => {
  it("a consistent bill has no gaps", () => {
    const p = previewLines(inv());
    expect(p).toMatchObject({ itemSum: "250.00", feeSum: "0.00", subtotalGap: "0.00", taxGap: "0.00", totalGap: "0.00" });
  });
  it("shows the subtotal, tax and total gap a correction creates, to the cent", () => {
    const r = must(fixLine(inv(), "a", { quantity: "6" }, AT));
    const p = previewLines(r.invoice);
    expect(p.itemSum).toBe("290.00");
    expect(p.subtotalGap).toBe("-40.00");
    expect(p.taxGap).toBe("-8.40"); // 21% of the extra 40.00
    expect(p.totalGap).toBe("-48.40");
    expect(p.proof?.steps.map((s) => s.key)).toEqual(expect.arrayContaining(["subtotal", "tax"]));
  });
  it("splitting never changes any total", () => {
    const before = previewLines(inv());
    const r = must(splitLine(inv(), "a", [{ description: "x", total: "33.33" }, { description: "y" }], AT, undefined, { lastTakesRest: true }));
    const after = previewLines(r.invoice);
    expect([after.itemSum, after.subtotalGap, after.taxGap, after.totalGap]).toEqual([before.itemSum, before.subtotalGap, before.taxGap, before.totalGap]);
  });
});
