import { describe, expect, it } from "vitest";
import { dayFirstToIso, detectLocale, parseLocaleAmount } from "./locale";
import { looseAmount, looseRead } from "./loose";
import { parseText } from "./parsers";

describe("locale-aware amounts", () => {
  it.each([
    ["1.250,00", "1250.00"], ["1,250.00", "1250.00"], ["1 250,00", "1250.00"], ["1 250,00", "1250.00"], ["1'250.00", "1250.00"],
    ["1.250,5", "1250.5"], ["12,50", "12.50"], ["12.50", "12.50"], ["€ 1.250,50", "1250.50"], ["1.234.567,89", "1234567.89"], ["0,125", "0.125"],
  ])("%s -> %s", (raw, want) => expect(parseLocaleAmount(raw)).toBe(want));
  it("settles a lone three-digit group by locale", () => {
    expect(parseLocaleAmount("1.250", "eu")).toBe("1250");
    expect(parseLocaleAmount("1,250", "eu")).toBe("1.250");
    expect(parseLocaleAmount("1,250", "us")).toBe("1250");
    expect(parseLocaleAmount("1.250", "us")).toBe("1.250");
  });
  it("rejects shapes that are not numbers instead of guessing", () => {
    for (const bad of ["1.2.3,4,5", "12,", "1,25,0", "abc", ""]) expect(parseLocaleAmount(bad), bad).toBeNull();
  });
  it("never truncates cents or reads thousands as decimals in free text", () => {
    expect(looseAmount("1.250,50")).toBe("1250.50");
    expect(looseAmount("1 250,00")).toBe("1250.00");
    expect(looseAmount("1.250")).toBe("1250");
  });
  it("keeps strict fields decimal when no locale is known (a CSV unit price of 1.250)", () => {
    const e = parseText("Vendor: Acme\nInvoice #: A-1\nInvoice date: 2026-05-04\nDue date: 2026-05-18\nCurrency: USD\nPower | 2 | 1.250 | 2.50\nTotal: 2.50", "USD");
    expect(e.lines[0].unitPrice).toBe("1.250");
  });
});

describe("European dates", () => {
  it("reads 04-05-2026 as 4 May on a Dutch bill, without asking", () => {
    const r = looseRead("Studio Noord B.V.\nFactuur 2026-0311\nFactuurdatum: 04-05-2026\nVervaldatum: 18-05-2026\nWerk 100,00\nTotaal 100,00", "EUR");
    expect([r.date, r.dueDate, r.ambiguousDate]).toEqual(["2026-05-04", "2026-05-18", false]);
  });
  it("stays cautious (and asks) outside a Dutch/EUR context", () => {
    const r = looseRead("Riverside Plumbing\nInvoice 2217\nDate 04/05/2026\nCall-out 60.00\nTotal 60.00", "GBP");
    expect(r.ambiguousDate).toBe(true);
  });
  it("only accepts real calendar dates", () => {
    expect(dayFirstToIso("04-05-2026")).toBe("2026-05-04");
    expect(dayFirstToIso("31-02-2026")).toBeNull();
    expect(dayFirstToIso("13-13-2026")).toBeNull();
  });
  it("does not accept a due date before the invoice date", () => {
    const e = parseText("Mobiel Plus B.V.\nFactuur MP-9001\nFactuurdatum: 18-05-2026\nVervaldatum: 04-05-2026\nAbonnement 25,00\nBTW 21% 5,25\nTotaal 30,25", "EUR");
    expect(e.date).toBe("2026-05-18");
    expect(e.dueDate).toBe("");
    expect(e.lowConfidence).toContain("dueDate");
    expect(e.notes?.join(" ")).toMatch(/before the invoice date/);
  });
  it("detects the locale from currency or Dutch terms", () => {
    expect(detectLocale("Factuurdatum 04-05-2026")).toBe("eu");
    expect(detectLocale("Total", "EUR")).toBe("eu");
    expect(detectLocale("Total due $5.00")).toBe("us");
    expect(detectLocale("Total 5.00")).toBeUndefined();
  });
});

describe("tax-inclusive receipts through the reader", () => {
  it("derives the BTW breakdown inside the lines instead of adding it on top", () => {
    const e = parseText("Café De Hoek\nBon 20931 04-05-2026\n2x Cappuccino 7,00\n1x Appeltaart 4,50\nTotaal 11,50", "EUR");
    expect(e.total).toBe("11.50");
    expect(e.lines.map((l) => l.total)).toEqual(["7.00", "4.50"]);
  });
  it("adds 9% and 21% BTW lines together", () => {
    const e = parseText("Apotheek Centrum\nBon 5521 02-05-2026\nParacetamol 3,40\nHoestdrank 6,05\nShampoo 5,00\nTotaal 14,45\nBTW 9% 0,28\nBTW 21% 0,87", "EUR");
    expect(e.taxAmount).toBe("1.15");
  });
});
