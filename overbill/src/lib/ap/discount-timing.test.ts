import { describe, expect, it } from "vitest";
import { parseDiscountText } from "./discount-timing";

describe("discount wording", () => {
  it("does not read a late fee as a discount when discounts are denied", () => {
    expect(parseDiscountText("Discounts are not offered; payment due within 30 days. Late fee 1.5% per month.")).toBeUndefined();
  });
  it("still reads an affirmative clause", () => {
    expect(parseDiscountText("Within 10 days 2% discount")).toMatchObject({ pct: "2", days: 10 });
  });
});
