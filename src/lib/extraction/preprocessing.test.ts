import { describe, expect, it } from "vitest";
import { detectNumberFormat, parseLocaleAmount } from "./locale";
import { parseCsv, parseText } from "./parsers";
import { canonicalizeText } from "./sanitize";
import { figuresOutOfStep } from "./two-pass";
import { qualityWarnings } from "./vision-preprocess";

describe("unicode normalisation", () => {
  it("reads the real minus sign, fullwidth figures and no-break spaces", () => {
    expect(canonicalizeText("−5.00 １２３．４５ 1 250 –7.50")).toBe("-5.00 123.45 1 250 -7.50");
    expect(canonicalizeText("Team plan – seats, 1–31 May")).toBe("Team plan – seats, 1–31 May");
    const r = parseText("Acme\nWidget　１００．００\nGoodwill credit −３０．００\nTotal Due: 70.00", "USD");
    expect(r).toMatchObject({ total: "70.00", discounts: "30.00" });
  });
});

describe("document number format", () => {
  it.each([["a 1,234.56\nb 5.00", "us"], ["a 1.234,56\nb 5,00", "eu"], ["a 1,23,456.78", "us"], ["a 12.50\nb 9.99", "us"], ["a 12,50", "eu"], ["a 12,50\nb 9.99", undefined], ["Date 01.11.2026\nqty 1,250", undefined]])("%j is %s", (text, want) => {
    expect(detectNumberFormat(text)).toBe(want);
  });
  it("reads lakh grouping", () => {
    expect(parseLocaleAmount("1,23,456.78")).toBe("123456.78");
    expect(parseText("Vendor: Acme\nCurrency: INR\nSetup | 1 | 1,23,456.78 | 1,23,456.78\nTotal: 1,23,456.78", "EUR").total).toBe("123456.78");
  });
  it("lets the figures beat the currency: a euro bill written 1,234.56", () => {
    const r = parseText("Acme Ltd\nCurrency: EUR\nLicence 1,200.00\nSupport €1,250\nTotal Due: 2,450.00", "EUR");
    expect(r.lines.map((l) => l.total)).toEqual(["1200.00", "1250"]);
  });
});

describe("CSV number format", () => {
  const head = "description;quantity;unit_price;line_total;currency;total\n";
  it("reads a dot as thousands when the file's other amounts use a decimal comma", () => {
    const r = parseCsv(`${head}Rack;1;1.250;1.250;EUR;3.250,50\nSupport;1;2.000,50;2.000,50;;`, "EUR");
    expect(r.lines.map((l) => l.total)).toEqual(["1250", "2000.50"]);
  });
  it("reads a bare dot group as thousands when nothing says the file writes figures the US way", () => {
    expect(parseCsv(`${head}Power;1;1.250;1.250;EUR;1.250`, "EUR").lines[0].unitPrice).toBe("1250");
  });
});

describe("photo quality warnings", () => {
  const good = { sharpness: 200, contrast: 180 };
  it("is quiet for a good photo", () => expect(qualityWarnings(good, 0, 3000)).toEqual([]));
  it.each([[{ ...good, sharpness: 30 }, 0, 3000, "blurred"], [{ ...good, contrast: 50 }, 0, 3000, "faint"], [good, 8, 3000, "tilted"], [good, 0, 700, "small"]])("names the trouble", (t, skew, side, word) => {
    expect(qualityWarnings(t, skew, side)[0]).toContain(word);
    expect(qualityWarnings(t, skew, side)[0]).toContain("minus signs");
  });
});

describe("photo rows out of step", () => {
  it("spots figures that slid off their names", () => {
    expect(figuresOutOfStep("Northgate Demo\nInvoice date: 2026-11-12\nDedicated server\n149.00 Backup add-on\n9.99 Subtotal\n158.99\nTotal due EUR 158.99")).toBe(true);
  });
  it("leaves a receipt that prints amounts first alone", () => {
    expect(figuresOutOfStep("Corner Cafe\n3.50 Flat white\n4.00 Croissant\nTotal 7.50")).toBe(false);
    expect(figuresOutOfStep("Corner Cafe\n12 Nov 2026\n3.50 Flat white\n4.00 Croissant\nTotal 7.50")).toBe(false);
  });
});
