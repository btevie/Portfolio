import { describe, expect, it } from "vitest";
import { contingencyFee, keepAnchor, shareOfBill } from "./anchors";

describe("contingency anchor", () => {
  it("computes a typical firm's cut to the exact cent", () => {
    expect(contingencyFee("100.00").toFixed(2)).toBe("30.00");
    expect(contingencyFee("33.33").toFixed(2)).toBe("10.00"); // 9.999 rounds half up
    expect(contingencyFee("0.05").toFixed(2)).toBe("0.02");
  });
  it("keeps Overbill's fee at exactly zero and splits to the cent", () => {
    const a = keepAnchor("33.33");
    expect(a.overbillFee.toFixed(2)).toBe("0.00");
    expect(a.keep.toFixed(2)).toBe("33.33");
    expect(a.keepWithFirm.plus(a.firmFee).toFixed(2)).toBe("33.33");
  });
  it("is zero for nothing recovered or junk input", () => {
    expect(keepAnchor("0").firmFee.toFixed(2)).toBe("0.00");
    expect(contingencyFee("1e309").toFixed(2)).toBe("0.00");
  });
});

describe("share of bill", () => {
  it("reads as a percentage of the bill", () => {
    expect(shareOfBill("4.00", "125.00")).toBe("3.2%");
    expect(shareOfBill("50.00", "100.00")).toBe("50%");
    expect(shareOfBill("12.00", "100.00")).toBe("12%");
  });
  it("never rounds a real overcharge down to 0.0%", () => {
    expect(shareOfBill("0.01", "1000.00")).toBe("<0.1%");
  });
  it("gives no share when there is no honest denominator", () => {
    expect(shareOfBill("4.00", "0")).toBeNull();
    expect(shareOfBill("4.00", "")).toBeNull();
    expect(shareOfBill("0", "100.00")).toBeNull();
    expect(shareOfBill("200.00", "100.00")).toBeNull();
  });
});
