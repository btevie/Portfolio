import { beforeEach, describe, expect, it } from "vitest";
import { analyzeCsv, applyCsvMapping, mappedText, missingRequired, rememberMapping } from "./csv-map";
import { inferColumns } from "./csv-infer";
import { parseCsv } from "./parsers";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
});

const THEIRS = "Supplier,Inv No,Date,Item,Qty,Price,Amount\nAcme Ltd,A-1,2026-11-01,Hosting,2,10.00,20.00\nAcme Ltd,A-1,2026-11-01,Support,1,5.00,5.00";

describe("CSV column mapping", () => {
  it("leaves a file with Overbill's own headers alone", () => {
    const a = analyzeCsv("description,quantity,unit_price\nX,1,2");
    expect(a.status).toBe("ready");
    expect(a.basis).toBe("exact");
  });
  it("asks what a generic total column means, even when the required headers are exact", () => {
    const a = analyzeCsv("description,quantity,unit_price,total\nHosting,2,10.00,20.00\nSupport,1,5.00,5.00");
    expect(a.status).toBe("confirm");
    expect(a.map.invoice_total).toBe(3);
    expect(a.map.line_total).toBeNull();
  });
  it("works the columns out itself when the amount equals quantity x price on every row", () => {
    const a = analyzeCsv(THEIRS);
    expect(a.status).toBe("ready");
    expect(a.basis).toBe("inferred");
    expect(a.map.description).toBe(3);
    expect(a.map.quantity).toBe(4);
    expect(a.map.unit_price).toBe(5);
    expect(a.map.line_total).toBe(6);
    expect(a.map.vendor).toBe(0);
    expect(missingRequired(a.map)).toEqual([]);
  });
  it("asks when the amount does not equal quantity x price, because it may be the invoice total repeated", () => {
    const a = analyzeCsv("Supplier,Item,Qty,Price,Amount\nAcme Ltd,Hosting,2,10.00,25.00\nAcme Ltd,Support,1,5.00,25.00");
    expect(a.status).toBe("confirm");
    expect(a.map.line_total).toBe(4);
  });
  it("produces text the existing parser reads, using the confirmed mapping", () => {
    const a = analyzeCsv(THEIRS);
    const r = parseCsv(mappedText(a, a.map), "EUR");
    expect(r.vendorName).toBe("Acme Ltd");
    expect(r.lines.map((l) => l.total)).toEqual(["20.00", "5.00"]);
  });
  it("reports what is missing, and remembers a mapping for the same headers", () => {
    const a = analyzeCsv("Thing,How many,Cost each\nA,1,2");
    expect(missingRequired(a.map)).toEqual(["Quantity"]); // "Thing" and "Cost each" are worked out; "How many" is not a word it knows
    const fixed = { ...a.map, description: 0, quantity: 1, unit_price: 2 };
    rememberMapping(a, fixed);
    const again = analyzeCsv("Thing,How many,Cost each\nB,3,4");
    expect(again.status).toBe("ready");
    expect(again.basis).toBe("remembered");
    expect(parseCsv(again.text, "EUR").lines[0].quantity).toBe("3");
  });
  it("does not use one column for two fields", () => {
    const a = analyzeCsv("description,qty,price,total\nX,1,2,2");
    const used = Object.values(a.map).filter((v) => v !== null);
    expect(new Set(used).size).toBe(used.length);
  });
});

describe("coderabbit review fixes", () => {
  it("rewrites an amount-only sheet into Overbill's layout", () => {
    const a = analyzeCsv("vendor,line_total\nAcme,20.00");
    expect(a.status).toBe("ready");
    expect(a.text.split("\n")[0]).toContain("quantity");
  });
  it("does not read a subtotal row as the invoice total", () => {
    const rows = [["Supplier", "Item", "Qty", "Price", "Amount"], ["Acme", "Hosting", "1", "100.00", "100.00"], ["Acme", "Tax", "1", "21.00", "21.00"], ["Subtotal", "", "", "", "100.00"]];
    expect(applyCsvMapping("", [], rows, { vendor: 0, description: 1, quantity: 2, unit_price: 3, line_total: 4 })).not.toContain("invoice_total");
  });
  it("gives a footer total over many invoices to none of them", () => {
    const rows = [["Invoice No", "Supplier", "Item", "Amount"], ["A-1", "Acme", "x", "20.00"], ["B-1", "Acme", "y", "30.00"], ["Total", "", "", "50.00"]];
    expect(applyCsvMapping("", [], rows, { invoice_number: 0, vendor: 1, description: 2, line_total: 3 })).not.toContain("50.00");
  });
  it("asks when two columns could be the unit price", () => {
    expect(inferColumns([["Item", "Qty", "Price", "Rate"], ["a", "1", "2.00", "3.00"]]).confident).toBe(false);
  });
  it("keeps Invoice Date and Invoice No as two different columns", () => {
    const m = inferColumns([["Invoice Date", "Invoice No", "Supplier", "Item", "Qty", "Price", "Amount"], ["2026-11-01", "A-100", "Acme", "x", "1", "5.00", "5.00"]]).map;
    expect([m.invoice_date, m.invoice_number]).toEqual([0, 1]);
  });
});
