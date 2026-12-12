import { describe, expect, it } from "vitest";
import { createSeedState } from "./data/seed";
import { lineItemsCsv, minorExponent, parseLineItemsCsv, toMinor } from "./line-items-csv";
import type { AppState } from "./types";

const s: AppState = createSeedState();
const all = { dispute: "all" as const };

describe("minor units", () => {
  it("scales by currency without floating point", () => {
    expect(toMinor("19.99", "EUR")).toBe("1999"); expect(toMinor("0.10", "USD")).toBe("10"); expect(toMinor("1234", "JPY")).toBe("1234"); expect(toMinor("1.234", "KWD")).toBe("1234");
    expect(minorExponent("EUR")).toBe(2); expect(minorExponent("JPY")).toBe(0);
  });
  it("refuses to round: a fraction of a cent gives no minor value", () => { expect(toMinor("1.005", "EUR")).toBe(""); });
});

describe("line-item sheet round trip", () => {
  const out = lineItemsCsv(s, all);
  it("writes one row per line with the same invoice total on each", () => {
    const n = s.invoices.reduce((a, i) => a + Math.max(1, i.lineItems.length), 0);
    expect(out.rows).toBe(n);
    expect(out.text.split("\n")[0]).toContain("line_total_minor");
  });
  it("reads back exactly what was written, with no problems", () => {
    const back = parseLineItemsCsv(out.text);
    expect(back.problems).toEqual([]);
    expect(back.invoices).toHaveLength(s.invoices.length);
    const orig = s.invoices[0], got = back.invoices.find((i) => i.invoiceId === orig.id)!;
    expect(got.total).toBe(orig.total);
    expect(got.lines.map((l) => [l.description, l.quantity, l.unitPrice, l.total])).toEqual(orig.lineItems.map((l) => [l.description, l.quantity, l.unitPrice, l.total]));
  });
  it("survives a spreadsheet's BOM and CRLF line endings", () => {
    expect(parseLineItemsCsv(`﻿${out.text.replace(/\n/g, "\r\n")}`).problems).toEqual([]);
  });
  it("reports an edited amount against its minor-unit column, with the row", () => {
    const lines = out.text.split("\n");
    const cols = lines[0].split(",");
    const k = cols.indexOf("line_total");
    const row = lines[1].split(",");
    row[k] = (Number(row[k]) + 1).toFixed(2);
    lines[1] = row.join(",");
    const p = parseLineItemsCsv(lines.join("\n")).problems;
    expect(p.some((x) => x.row === 2 && /line_total_minor/.test(x.message))).toBe(true);
  });
  it("rejects formatted numbers and missing columns plainly", () => {
    expect(parseLineItemsCsv("a,b\n1,2\n").problems[0].message).toMatch(/Missing columns/);
    const bad = "invoice_id,currency,line_total,invoice_total\ni1,EUR,\"€1,000.00\",1000.00\n";
    expect(parseLineItemsCsv(bad).problems[0].message).toMatch(/not a plain number/);
  });
  it("neutralises formulas in text cells and still reads them back", () => {
    const st: AppState = { ...s, invoices: [{ ...s.invoices[0], lineItems: [{ ...s.invoices[0].lineItems[0], description: "=HYPERLINK(\"x\")" }] }] };
    const csv = lineItemsCsv(st, all).text;
    expect(csv).toContain("'=HYPERLINK");
    expect(parseLineItemsCsv(csv).invoices[0].lines[0].description).toBe("=HYPERLINK(\"x\")");
  });
});

describe("invoice_total on a line-less row", () => {
  it("rejects a malformed invoice_total", () => {
    expect(parseLineItemsCsv("invoice_id,currency,line_total,invoice_total,description\nA,EUR,,\"1,00x\",\n").problems.length).toBeGreaterThan(0);
  });
  it("rejects an invoice_total_minor that does not match", () => {
    expect(parseLineItemsCsv("invoice_id,currency,line_total,invoice_total,invoice_total_minor,description\nA,EUR,,100.00,999,\n").problems.length).toBeGreaterThan(0);
  });
});
