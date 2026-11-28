import { describe, expect, it } from "vitest";
import { statementToText } from "./statement";
import { columnRows, type OcrWord } from "./ocr-layout";
import { parseText } from "./parsers";

// Reading rows as the OCR produced them for a two-column utility bill (right-hand "please pay" panel interleaved).
const ROWS = [
  "The Hongkong Electric Co., Ltd.", "Account Number", "4454012903", "Date of Bill  16/11/2026",
  "Residential Tariff  Deposit Amount $1,400.00",
  "Meter Number  Present Reading  Previous Reading  Units", "1582970  6447  6181  266",
  "Charge for Current Period  |  This Amount  |", "Basic Charge  $245.68  |  |", "$387.00",
  "Fuel Clause Charge :  |", "16/10/2026-31/10/2026  137 unitsx  59.3 ¢/unit  81.24  |",
  "01/11/2026-15/11/2026  129 units x  55.1 ¢/unit  71.08  |  PPS Merchant Code: 03  |",
  "Special Electricity Subsidy  -10.96", "$387.04", "Account Summary", "Previous Bill Total  $1,792.75",
  "Payment on 20/10/2026 - Thank You  1,792.00", "Charge for Current Period  387.04", "Total  387.79", "Balance Carried Forward  -0.79", "Please Pay This Amount  $387.00",
];

describe("statementToText", () => {
  const st = statementToText(ROWS)!;
  it("reads charges, the subsidy as a discount, and the period total", () => {
    const e = parseText(st.text, "HKD", "ocr");
    expect(e.vendorName).toBe("The Hongkong Electric Co., Ltd.");
    expect(e.lines.map((l) => l.total)).toEqual(["245.68", "81.24", "71.08"]);
    expect(e.subtotal).toBe("398.00");
    expect(e.discounts).toBe("10.96");
    expect(e.total).toBe("387.04");
    expect(e.date).toBe("2026-11-16");
    expect(e.currency).toBe("HKD");
  });
  it("turns unit-rate rows into quantity × unit price, with cents converted to dollars", () => {
    const e = parseText(st.text, "HKD", "ocr");
    expect(e.lines[1].quantity).toBe("137");
    expect(e.lines[1].unitPrice).toBe("0.593");
  });
  it("says when the amount to pay differs from the period's charges", () => {
    expect(st.notes.join(" ")).toContain("387.00");
  });
  it("copes with a misread cents mark (g/unit) by letting the row's amount decide", () => {
    const e = parseText(statementToText(ROWS.map((r) => r.replace("55.1 ¢/unit", "55.1 g/unit")))!.text, "HKD", "ocr");
    expect(e.lines[2].unitPrice).toBe("0.551");
  });
  it("refuses when the charges do not add up to any stated total", () => {
    expect(statementToText(ROWS.map((r) => r.replace("$245.68", "$245.00")))).toBeNull();
  });
  it("refuses a row whose quantity × rate does not match its amount", () => {
    expect(statementToText(ROWS.map((r) => r.replace("81.24", "91.24")))).toBeNull();
  });
  it("returns null for text that is not a statement", () => {
    expect(statementToText(["Hello", "Total 10.00"])).toBeNull();
  });
});

describe("columnRows", () => {
  const w = (text: string, x0: number, y0: number, x1 = x0 + text.length * 8): OcrWord => ({ text, x0, y0, x1, y1: y0 + 14, conf: 90 });
  it("orders words into rows left to right and splits distant words with two spaces", () => {
    const rows = columnRows([w("Basic", 10, 100), w("Charge", 60, 101), w("$245.68", 400, 100), w("Next", 10, 130)]);
    expect(rows).toEqual(["Basic Charge  $245.68", "Next"]);
  });
  it("drops low-confidence junk", () => {
    expect(columnRows([{ ...w("~~", 10, 10), conf: 5 }, w("Ok", 40, 10)])).toEqual(["Ok"]);
  });
});
