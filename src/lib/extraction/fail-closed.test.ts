import { describe, expect, it } from "vitest";
import { extractInvoice } from "./index";
import { findingBasis } from "../evidence";

const ctx = { defaultCurrency: "EUR" as const };

describe("extraction fails closed", () => {
  it("refuses an unknown file type instead of inventing figures", async () => {
    await expect(extractInvoice({ kind: "file", name: "invoice.xyz", type: "", size: 3, data: new ArrayBuffer(3) }, ctx)).rejects.toThrow(/can't be read/);
  });
  it("refuses a PDF that cannot be opened instead of inventing figures", async () => {
    const data = new TextEncoder().encode("%PDF-1.4 demo").buffer as ArrayBuffer;
    await expect(extractInvoice({ kind: "file", name: "my-real-invoice.pdf", type: "application/pdf", size: data.byteLength, data }, ctx)).rejects.toThrow();
  });
});

describe("finding basis", () => {
  it("separates exact checks from estimates", () => {
    expect(findingBasis({ ruleId: "arithmetic" }).kind).toBe("exact");
    expect(findingBasis({ ruleId: "contract_rate" }).kind).toBe("contract");
    expect(findingBasis({ ruleId: "price_history" }).kind).toBe("estimate");
    expect(findingBasis({ ruleId: "unexpected_fee" }).kind).toBe("estimate");
  });
});
