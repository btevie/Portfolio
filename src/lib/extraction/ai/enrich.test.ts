import { describe, expect, it } from "vitest";
import { applyDescriptions, vetRules } from "./enrich";

describe("description rewrites", () => {
  it("refuses a rewrite that drops or adds a number", () => {
    const lines = [{ description: "Plan 100 GB" }];
    expect(applyDescriptions(lines, { descriptions: [{ i: 0, text: "Plan" }] }).changed).toEqual([]);
    expect(applyDescriptions(lines, { descriptions: [{ i: 0, text: "Plan 200 GB" }] }).changed).toEqual([]);
    expect(applyDescriptions(lines, { descriptions: [{ i: 0, text: "Storage plan 100 GB" }] }).changed).toHaveLength(1);
  });
});

describe("rate evidence", () => {
  it("accepts a rate printed with a thousands separator", () => {
    const out = vetRules({ contractRates: [{ match: "Hosting", unitPrice: "1234.56", unit: "month" }], renewal: undefined } as never, "Hosting EUR 1,234.56 per month");
    expect(out).toHaveLength(1);
    expect(vetRules({ contractRates: [{ match: "Hosting", unitPrice: "1234.56", unit: "month" }], renewal: undefined } as never, "Hosting EUR 99.00 per month")).toEqual([]);
  });
});
