import { describe, expect, it } from "vitest";
import { eigenRisicoQuestions, planFromRemaining } from "./eigen-risico";
import type { Invoice } from "./types";

const inv = (id: string, vendor: string, er: string, extra: string[] = []): Invoice => ({
  id, vendorId: vendor, vendorName: vendor, number: id, date: "2026-03-01", dueDate: "2026-04-01", currency: "EUR", medical: true, createdAt: 1,
  lineItems: [{ id: "a", description: "Eigen risico", quantity: "1", unitPrice: er, total: er, kind: "item" }, ...extra.map((d, i) => ({ id: `x${i}`, description: d, quantity: "1", unitPrice: "20", total: "20", kind: "item" as const }))],
  subtotal: er, discounts: "0", fees: "0", taxAmount: "0", total: er, paymentStatus: "unpaid", source: "upload",
});

describe("eigenRisicoQuestions", () => {
  it("flags double counting across two hospitals", () => {
    const a = inv("a", "Ziekenhuis A", "385"), b = inv("b", "Ziekenhuis B", "200");
    expect(eigenRisicoQuestions(b, [a, b], undefined).join(" ")).toMatch(/yearly maximum/);
  });
  it("flags more than the remaining amount", () => {
    const plan = planFromRemaining("100", "2026-03-01", 2026)!;
    expect(eigenRisicoQuestions(inv("a", "Z", "250"), [], plan).join(" ")).toMatch(/only/);
  });
  it("flags huisarts lines charged to eigen risico", () => {
    expect(eigenRisicoQuestions(inv("a", "Huisartsenpraktijk", "40", ["Consult huisarts"]), [], undefined).join(" ")).toMatch(/without eigen risico/);
  });
  it("rejects a remaining amount above the maximum", () => { expect(planFromRemaining("500", "2026-01-01", 2026)).toBeNull(); });
});
