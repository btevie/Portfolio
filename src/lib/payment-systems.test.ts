import { describe, expect, it } from "vitest";
import { readPayDetails } from "./ap/payee-drift";
import { isCurrency } from "./currencies";
import { createSeedState } from "./data/seed";

describe("payment systems beyond banks and cards", () => {
  const base = createSeedState().invoices[0];
  const withText = (t: string) => ({ ...base, number: "X-1", payDetails: undefined, lineItems: [{ ...base.lineItems[0], description: t }] });
  it("reads a mobile wallet or QR payment as its own method", () => {
    for (const t of ["Pay with KBZPay", "Wave Money accepted", "Scan to pay (MMQR)", "Pay by mobile wallet", "GCash"]) expect(readPayDetails(withText(t)).method).toBe("mobile_wallet");
    expect(readPayDetails(withText("Pay by bank transfer")).method).toBe("bank_transfer");
  });
  it("knows the kyat, taka, riel and kip", () => { for (const c of ["MMK", "BDT", "KHR", "LAK"]) expect(isCurrency(c)).toBe(true); });
});
