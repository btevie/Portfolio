import { describe, expect, it } from "vitest";
import { epcText } from "./epc-qr";

const base = { name: "Café Zöë B.V.", iban: "NL91 ABNA 0417 1643 00", amount: 45.5, reference: "F-2026-001" };

describe("SEPA payment QR text", () => {
  it("fills the fields in the EPC order", () => {
    expect(epcText(base)!.split("\n")).toEqual(["BCD", "002", "1", "SCT", "", "Cafe Zoe B.V.", "NL91ABNA0417164300", "EUR45.50", "", "", "F-2026-001"]);
  });
  it("puts a valid RF reference in the structured field", () => {
    expect(epcText({ ...base, reference: "RF18 5390 0754 7034" })!.split("\n").slice(9)).toEqual(["RF18539007547034", ""]);
  });
  it("refuses a wrong IBAN, a zero or missing amount, or no name", () => {
    expect(epcText({ ...base, iban: "NL91ABNA0417164301" })).toBeNull();
    expect(epcText({ ...base, amount: 0 })).toBeNull();
    expect(epcText({ ...base, amount: NaN })).toBeNull();
    expect(epcText({ ...base, name: "  " })).toBeNull();
  });
});
