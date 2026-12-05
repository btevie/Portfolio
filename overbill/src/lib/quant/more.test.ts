import { describe, expect, it } from "vitest";
import type { Invoice } from "../types";
import { threeWay, translatedDuplicates } from "./checks";
import { payTiming } from "./pay-timing";
import { seasonalExpectation } from "./season";
import { expectedCharge, parseTiers } from "./tariff";

const inv = (lines: string[], o: Partial<Invoice> = {}) => ({ id: "a", vendorName: "Smile Dental", number: "SD-100", date: "2026-10-01", dueDate: "2026-10-31", total: "50.00", currency: "EUR",
  lineItems: lines.map((description, n) => ({ id: String(n), description, quantity: "1", unitPrice: "25.00", total: "25.00" })), ...o }) as Invoice;

describe("more quant", () => {
  it("prices tiers, allowance and promo", () => {
    const t = { match: "data", currency: "EUR" as const, included: "10", tiers: parseTiers("100:0.20, :0.10")!, promoPrice: "0.05", promoEnds: "2026-01-31" };
    expect(expectedCharge(t, "160", "2026-10-01").toString()).toBe("25");
    expect(expectedCharge(t, "160", "2026-01-15").toString()).toBe("7.5");
    expect(parseTiers("100:0.2")).toBeNull();
    expect(parseTiers("100:0.2, 50:0.1, :0.05")).toBeNull();
  });
  it("matches translated duplicate lines only", () => {
    expect(translatedDuplicates(inv(["Periodiek mondonderzoek", "Periodic oral exam C002"]))).toHaveLength(1);
    expect(translatedDuplicates(inv(["Periodiek mondonderzoek", "Teeth whitening"]))).toHaveLength(0);
  });
  it("flags debits above the insurer statement", () => {
    expect(threeWay(inv([]), { patientResponsibility: "20.00", deadlines: [] }, [{ date: "2026-10-05", description: "SMILE DENTAL SD-100", amount: "50.00", line: 2 }])).toMatchObject({ excess: "30.00" });
  });
  it("needs two years before claiming seasonality", () => {
    const h = Array.from({ length: 24 }, (_, n) => ({ date: `${2024 + Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}-01`, total: n % 12 === 0 ? 200 : 100 }));
    expect(seasonalExpectation(h, "2026-01-01")!.expected).toBeCloseTo(200);
    expect(seasonalExpectation(h.slice(1), "2026-01-01")).toBeNull();
  });
  it("schedules a discount before the due date", () => {
    expect(payTiming([inv(["2% discount within 10 days"])], "2026-10-02")[0].payOn).toBe("2026-10-11");
  });
});
