import { describe, expect, it } from "vitest";
import { findSubscriptions, payeeKey } from "./subscriptions";
import type { BankTx } from "./match";

const tx = (date: string, description: string, amount: string, line = 1): BankTx => ({ date, description, amount, line });

describe("findSubscriptions", () => {
  it("normalises the payee", () => {
    expect(payeeKey("SEPA Incasso Netflix NL 12345 ref 99")).toBe("netflix nl");
  });
  it("flags a sudden price rise", () => {
    const t = ["01", "02", "03", "04", "05"].map((m, i) => tx(`2026-${m}-03`, "Spotify AB", i < 4 ? "10.99" : "12.99"));
    const s = findSubscriptions(t);
    expect(s[0].leaks[0].kind).toBe("price_rise");
    expect(s[0].leaks[0].impact).toBeCloseTo(24, 0);
  });
  it("flags a double charge", () => {
    const t = [tx("2026-01-03", "Gym Fit", "25"), tx("2026-02-03", "Gym Fit", "25"), tx("2026-03-03", "Gym Fit", "25"), tx("2026-04-03", "Gym Fit", "25"), tx("2026-04-20", "Gym Fit", "25")];
    expect(findSubscriptions(t)[0].leaks.some((l) => l.kind === "double_charge")).toBe(true);
  });
  it("ignores one-off shops and stable subscriptions", () => {
    const t = [tx("2026-01-03", "Albert Heijn", "40"), tx("2026-05-09", "Albert Heijn", "55"), ...["01", "02", "03", "04"].map((m) => tx(`2026-${m}-01`, "Ziggo", "50"))];
    const s = findSubscriptions(t);
    expect(s).toHaveLength(1);
    expect(s[0].leaks).toHaveLength(0);
  });
});
