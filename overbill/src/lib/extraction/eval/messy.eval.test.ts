import { describe, expect, it } from "vitest";
import { parseText } from "../parsers";
import { MESSY } from "./messy-corpus";

/** Every messy bill must be read exactly: total, each charge, and the tax, number, date and vendor where the bill states them. */
describe("messy bills corpus", () => {
  it.each(MESSY.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const e = parseText(c.text, "EUR", "text");
    const got = { total: Number(e.total), lines: e.lines.map((l) => Number(l.total)), ...(c.tax ? { tax: Number(e.taxAmount) } : {}), ...(c.number ? { number: e.number } : {}), ...(c.date ? { date: e.date } : {}), ...(c.vendor ? { vendor: e.vendorName } : {}) };
    const want = { total: Number(c.total), lines: c.lines.map(Number), ...(c.tax ? { tax: Number(c.tax) } : {}), ...(c.number ? { number: c.number } : {}), ...(c.date ? { date: c.date } : {}), ...(c.vendor ? { vendor: c.vendor } : {}) };
    expect(got).toEqual(want);
  });
});
