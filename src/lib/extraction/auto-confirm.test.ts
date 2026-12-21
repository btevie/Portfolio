import { describe, expect, it } from "vitest";
import { autoConfirmTotal } from "./auto-confirm";
import { prepareVerifier } from "../grounding/draft-verifier";
import type { ExtractedInvoice } from "./types";

const text = "Acme BV\nInvoice 7\nHosting 2 x 10.00 20.00\nSetup 5.00\nTax 5.25\nTotal 30.25";
const base = { vendorName: "Acme BV", number: "7", date: "2026-03-05", dueDate: "2026-04-05", currency: "EUR", lines: [{ description: "Hosting", quantity: "2", unitPrice: "10.00", total: "20.00", kind: "item" }, { description: "Setup", quantity: "1", unitPrice: "5.00", total: "5.00", kind: "item" }], subtotal: "25.00", discounts: "0.00", fees: "0.00", taxAmount: "5.25", total: "30.25", lowConfidence: ["total"], method: "text" } as unknown as ExtractedInvoice;

describe("auto-confirm the total", () => {
  it("clears a lone doubt when the total is in the text and everything adds up to the cent", () => {
    const out = autoConfirmTotal(base, text);
    expect(out.lowConfidence).toEqual([]);
    expect(out.notes?.[0]).toMatch(/confirmed automatically/);
  });
  it("keeps the review when the figures do not add up, the total is not in the text, or anything else is in doubt", () => {
    expect(autoConfirmTotal({ ...base, total: "31.25" }, text.replace("30.25", "31.25")).lowConfidence).toEqual(["total"]); // lines do not reach it
    expect(autoConfirmTotal(base, text.replace("30.25", "99.99")).lowConfidence).toEqual(["total"]); // not written in the text
    expect(autoConfirmTotal({ ...base, lowConfidence: ["total", "date"] }, text).lowConfidence).toEqual(["total", "date"]);
    expect(autoConfirmTotal({ ...base, notes: ["Assumed the date"] }, text).lowConfidence).toEqual(["total"]);
    expect(autoConfirmTotal({ ...base, method: "ocr" }, text).lowConfidence).toEqual(["total"]);
    expect(autoConfirmTotal({ ...base, medical: true }, text).lowConfidence).toEqual(["total"]);
    expect(autoConfirmTotal(base, undefined).lowConfidence).toEqual(["total"]);
  });
});

describe("auto-confirm edge cases", () => {
  it("keeps the review when the extracted total is the pre-tax subtotal and the printed total includes tax", () => {
    const e = { ...base, lines: [{ description: "Service", quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" }], subtotal: "100.00", taxAmount: "21.00", total: "100.00" } as unknown as ExtractedInvoice;
    expect(autoConfirmTotal(e, "Service 100.00\nVAT 21.00\nTotal 121.00").lowConfidence).toEqual(["total"]);
  });
  it("does not read 12.00 out of 112.00", () => {
    const e = { ...base, lines: [{ description: "Fee", quantity: "1", unitPrice: "12.00", total: "12.00", kind: "item" }], subtotal: "12.00", taxAmount: "0.00", total: "12.00" } as unknown as ExtractedInvoice;
    expect(autoConfirmTotal(e, "Fee 112.00\nTotal 112.00").lowConfidence).toEqual(["total"]);
    expect(autoConfirmTotal(e, "Fee 12.00\nTotal 12.00").lowConfidence).toEqual([]);
  });
});

describe("prepared verifier", () => {
  it("reads the record once, and stops flagging figures the person says are theirs", () => {
    const check = prepareVerifier({ corpus: ["Total 30.25 EUR"] });
    expect(check("Pay 30.25 EUR").ok).toBe(true);
    const bad = check("Pay 30.25 EUR, ref NL91ABNA0417164300");
    expect(bad.violations.map((v) => v.text)).toEqual(["NL91ABNA0417164300"]);
    expect(check("Pay 30.25 EUR, ref NL91ABNA0417164300", new Set(["NL91ABNA0417164300"])).ok).toBe(true);
  });
});
