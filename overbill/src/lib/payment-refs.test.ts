import { describe, expect, it } from "vitest";
import { findPaymentReferences, validBelgian, validBoletoFields, validClabe, validFinnish, validLuhn, validRf, validSwissQrr } from "./payment-refs";

describe("check digits", () => {
  it("ISO 11649 RF", () => { expect(validRf("RF18 5390 0754 7034")).toBe(true); expect(validRf("RF19 5390 0754 7034")).toBe(false); });
  it("Belgian OGM", () => { expect(validBelgian("090933755493")).toBe(true); expect(validBelgian("090933755494")).toBe(false); });
  it("Swiss QR reference", () => { expect(validSwissQrr("210000000003139471430009017")).toBe(true); expect(validSwissQrr("210000000003139471430009018")).toBe(false); });
  it("Finnish viite", () => { expect(validFinnish("1232")).toBe(true); expect(validFinnish("1234")).toBe(false); });
  it("Luhn (Swedish OCR, Norwegian KID)", () => { expect(validLuhn("1234567897")).toBe(true); expect(validLuhn("1234567890")).toBe(false); });
  it("Mexican CLABE", () => { expect(validClabe("002010077777777771")).toBe(true); expect(validClabe("002010077777777772")).toBe(false); });
  it("Brazilian boleto", () => { expect(validBoletoFields("00190.00009 01234.567893 01234.567894 1 84770000012345")).toBe(false); });
});

describe("finding them in text", () => {
  it("flags a bad RF and passes a good one", () => {
    const hits = findPaymentReferences("Please pay with reference RF19 5390 0754 7034 and also RF18 5390 0754 7034");
    expect(hits.map((h) => h.valid)).toEqual([false, true]);
  });
  it("reads a Belgian +++ reference", () => {
    const hits = findPaymentReferences("Mededeling: +++090/9337/55493+++");
    expect(hits).toHaveLength(1);
    expect(hits[0].valid).toBe(true);
    expect(findPaymentReferences("+++090/9337/55494+++")[0].valid).toBe(false);
  });
  it("only checks labelled numbers for the schemes that look like any number", () => {
    expect(findPaymentReferences("Order 12345678 for 2026")).toEqual([]);
    expect(findPaymentReferences("OCR: 1234567890")[0]).toMatchObject({ scheme: "se-ocr", valid: false });
    expect(findPaymentReferences("KID 1234567897")[0]).toMatchObject({ scheme: "no-kid", valid: true });
    expect(findPaymentReferences("Viitenumero: 1234")[0]).toMatchObject({ scheme: "fi-viite", valid: false });
    expect(findPaymentReferences("CLABE: 002010077777777772")[0]).toMatchObject({ scheme: "mx-clabe", valid: false });
  });
});

import { createSeedState } from "./data/seed";
import { paymentReferenceFindings } from "./audit/payment-guard";
describe("as a finding", () => {
  it("is raised for a typed reference with wrong check digits, and not for a good one", () => {
    const base = createSeedState().invoices[0];
    expect(paymentReferenceFindings({ ...base, payDetails: { reference: "RF19 5390 0754 7034" } })).toHaveLength(1);
    expect(paymentReferenceFindings({ ...base, payDetails: { reference: "RF18 5390 0754 7034" } })).toHaveLength(0);
  });
});
