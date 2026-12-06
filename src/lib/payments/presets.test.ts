import { describe, expect, it } from "vitest";
import { guessColumns } from "./presets";

describe("guessColumns (pre-selected statement columns)", () => {
  it("picks the obvious headers", () => {
    expect(guessColumns(["Date", "Description", "Amount", "Currency", "Reference"])).toEqual({ date: "Date", description: "Description", amount: "Amount", currency: "Currency", reference: "Reference" });
  });
  it("handles bank-style names and leaves unknowns unset", () => {
    const g = guessColumns(["Booking date", "Payee", "Bedrag", "Balance"]);
    expect(g).toMatchObject({ date: "Booking date", description: "Payee", amount: "Bedrag" });
    expect(g.currency).toBeUndefined();
  });
});
