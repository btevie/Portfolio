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

describe("statementToText: boxed summary bill (gas), read by matching the stated payment", () => {
  const GAS = [
    "Estimated consumption is over 2 months, please report  Account num ner er  7 7378-0666-72", "MDM  MACDONALD  ZIN  THIN", "Bill information  Billing date : 2026/11/13",
    "Payment Amount", "Bal b/f  Gas Charge  Other Charges", "+  4  =  $1,242.00", "$0.00  $642.96  $600.00  Odd cents to be carried", "forward $0.96",
    "2026/09/18 (178 Actual) - 2026/10/12 (191 Estimate)  (13 Units =  624 MJ)", "Gas charge  $185.83", "Fuel cost adjustment (5.140 cents per MJ)  $32.07",
    "2026/10/12 (191 Estimate) - 2026/11/12 (215 Estimate) (24 Units = 1152 MJ)", "Gas charge  $342.64  For other payment methods,", "Fuel cost adjustment (6.200 cents per MJ)  $71.42", "Monthly maintenance charge  $11.00",
    "$425.06  Self-reading anytime", "es Charge  $642.96", "Deposit  $600.00", "Other Charges  $600.00",
    "Please pay this bill by 2026/11/25", "iT 1 HR 17  The Hong Kong and China Gas Company Limited",
  ];
  const e = parseText(statementToText(GAS)!.text, "HKD", "ocr");
  it("finds the unique set of charges that add up to the payment plus carried-forward cents", () => {
    expect(e.total).toBe("1242.96");
    expect(e.lines.map((l) => l.total).sort()).toEqual(["11.00", "185.83", "32.07", "342.64", "600.00", "71.42"]);
    expect(e.lines.some((l) => l.description === "Deposit")).toBe(true);
  });
  it("reads vendor, dates and currency, and ignores the account number", () => {
    expect(e.vendorName).toBe("The Hong Kong and China Gas Company Limited");
    expect(e.date).toBe("2026-11-13");
    expect(e.dueDate).toBe("2026-11-25");
    expect(e.currency).toBe("HKD");
    expect(e.number).toBe("7378066672-20261113");
  });
  it("labels repeated charges by their period so they are not mistaken for duplicates", () => {
    expect(new Set(e.lines.map((l) => l.description)).size).toBe(e.lines.length);
  });
  it("refuses when the payment cannot be matched by any set of charges", () => {
    expect(statementToText(GAS.map((r) => r.replace("$1,242.00", "$1,100.00")))).toBeNull();
  });
});
