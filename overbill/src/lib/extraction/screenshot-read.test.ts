import { describe, expect, it } from "vitest";
import { cleanOcrLines } from "./ocr-clean";
import { parseText } from "./parsers";
import { pdfLinesToText, textDate } from "./pdf-layout";

// Text exactly as Tesseract returns it for a phone screenshot of a utility bill: label, big gap, price with a euro sign.
const OCR = `Vattenfall Energie

Invoice number: 2026-48213

Invoice date: 12 Nov 2026

Due date: 26 Nov 2026

Electricity usage 312 kWh                            € 84,20
Gas usage 118 m3                                    € 96,75
Standing charge                                     € 17,50
Admin fee                                                  €9,95
VAT 21%                                                     € 43,68
Total                                            € 252,08
`;

describe("screenshots of bills with one price per line", () => {
  const read = (t: string) => parseText(pdfLinesToText(cleanOcrLines(t.split(/\r?\n/))), "EUR", "ocr");
  it("keeps every charge line instead of collapsing to one total line", () => {
    const e = read(OCR);
    expect(e.lines.map((l) => [l.description, l.total])).toEqual([["Electricity usage 312 kWh", "84.20"], ["Gas usage 118 m3", "96.75"], ["Standing charge", "17.50"], ["Admin fee", "9.95"]]);
    expect(e.total).toBe("252.08");
  });
  it("turns written-out dates into ISO dates", () => {
    const e = read(OCR);
    expect(e.date).toBe("2026-11-12");
    expect(e.dueDate).toBe("2026-11-26");
  });
  it("does not mistake dates, ids, phone or account numbers for charges", () => {
    const t = pdfLinesToText(["Acme BV", "Invoice number 2026.48", "Customer number 123456,78", "IBAN NL91ABNA0417164300 12.34", "Page 2 of 3", "Hosting € 10,00", "Total € 10,00"]);
    expect(t.split("\n").filter((l) => l.includes(" | "))).toEqual(["Hosting | 1 | 10,00 | 10,00"]);
  });
  it.each([["12 Nov 2026", "2026-11-12"], ["12 november 2026", "2026-11-12"], ["3 mrt 2026", "2026-03-03"], ["Nov 12, 2026", "2026-11-12"], ["1 Dezember 2026", "2026-12-01"], ["31 Feb 2026x", "31 Feb 2026x"], ["yesterday", "yesterday"]])("textDate(%s)", (a, b) => expect(textDate(a)).toBe(b));
});
