import { describe, expect, it } from "vitest";
import { parseText } from "./parsers";

const bill = (head: string[], ...rows: string[]) => parseText(["Vendor: Energie NV", "Currency: EUR", ...head, ...rows].join("\n"), "EUR");
const POWER = "Stroom | 1 | 100.00 | 100.00";

describe("credits printed without a minus sign", () => {
  it.each(["Vermindering energiebelasting", "Teruggave", "Korting", "Rebate", "Account credit"])("negates %s when that is what adds up", (name) => {
    const r = bill(["Subtotal: 80.00", "Tax: 16.80", "Total: 96.80"], POWER, `${name} | 1 | 20.00 | 20.00`);
    expect(r.lines[1]).toMatchObject({ unitPrice: "-20.00", total: "-20.00" });
    expect(r.notes?.[0]).toContain("read as a credit");
  });

  it("moves it to discounts when the subtotal is before the credit", () => {
    const r = bill(["Subtotal: 100.00", "Tax: 16.80", "Total: 96.80"], POWER, "Teruggave | 1 | 20.00 | 20.00");
    expect(r.lines).toHaveLength(1);
    expect(r.discounts).toBe("20.00");
  });

  it("leaves a charge with a credit word alone when the bill adds up", () => {
    const r = bill(["Subtotal: 120.00", "Tax: 25.20", "Total: 145.20"], POWER, "Credit card surcharge | 1 | 20.00 | 20.00 | fee");
    expect(r.lines[1].total).toBe("20.00");
  });

  it("changes nothing when negating does not make it add up", () => {
    const r = bill(["Subtotal: 90.00", "Total: 90.00"], POWER, "Korting | 1 | 20.00 | 20.00");
    expect(r.lines[1].total).toBe("20.00");
  });
});

describe("an unsigned credit is only read as one when there is a single exact answer", () => {
  it("leaves a near miss as printed", () => {
    const r = bill(["Subtotal: 80.01", "Total: 80.01"], POWER, "Korting | 1 | 20.00 | 20.00");
    expect(r.lines[1].total).toBe("20.00");
  });
  it("leaves two equally possible lines as printed", () => {
    const r = bill(["Subtotal: 100.00", "Total: 100.00"], POWER, "Korting A | 1 | 20.00 | 20.00", "Korting B | 1 | 20.00 | 20.00", "Water | 1 | 20.00 | 20.00");
    expect(r.lines.filter((l) => l.total.startsWith("-"))).toEqual([]);
  });
});
