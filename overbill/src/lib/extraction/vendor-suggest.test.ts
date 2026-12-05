import { describe, expect, it } from "vitest";
import { collapseRepeatedWords, KNOWN_UTILITIES, suggestVendor } from "./vendor-suggest";

describe("vendor suggestions for scanned names", () => {
  it("collapses doubled words", () => {
    expect(collapseRepeatedWords("Hong Kong Kong and and Gas")).toBe("Hong Kong and Gas");
  });
  it("matches the misread Hong Kong gas company", () => {
    expect(suggestVendor("Chi Chia Gas Compariy Limited", KNOWN_UTILITIES)).toBe("Hong Kong and China Gas Company Limited");
    expect(suggestVendor("Hong Kong Kong and and China Gas Company", KNOWN_UTILITIES)).toBe("Hong Kong and China Gas Company Limited");
  });
  it("prefers the person's own vendors", () => {
    expect(suggestVendor("Brightlne Telecom", ["Brightline Telecom", ...KNOWN_UTILITIES])).toBe("Brightline Telecom");
  });
  it("stays quiet for exact matches and unrelated names", () => {
    expect(suggestVendor("Brightline Telecom Ltd", ["Brightline Telecom"])).toBeNull();
    expect(suggestVendor("Gas Company", KNOWN_UTILITIES)).toBeNull();
    expect(suggestVendor("Northwind Hosting", KNOWN_UTILITIES)).toBeNull();
    expect(suggestVendor("", KNOWN_UTILITIES)).toBeNull();
  });
});
