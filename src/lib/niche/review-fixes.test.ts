/* eslint-disable @typescript-eslint/no-explicit-any -- tests feed deliberately malformed data */
import { describe, expect, it } from "vitest";
import { bill, line } from "../pro/fixtures";
import type { Vendor } from "../types";
import { usageFindings } from "./usage";
import { configFromSettings } from "../audit/engine";
import { createSeedState } from "../data/seed";
import { cleanNicheTerms, cleanNicheTermsReport } from "./validate";

const vendor: Vendor = { id: "v-t", name: "Test Vendor BV", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: false } };
describe("niche review fixes", () => {
  const ctx: any = { today: "2026-11-20", invoices: [], contractRates: [], vendor, config: configFromSettings(createSeedState().settings) };
  it("1.500 units remaining is 1500", () => {
    const inv = bill({ lineItems: [line("Overage usage", "2000", "1.00", "2000.00"), line("Includes 1.500 units remaining", "1", "0.00", "0.00")], total: "2000.00" });
    expect(usageFindings(inv, ctx)[0].amountAtRisk).toBe("1500.00");
  });
  it("Prepaid balance 1.500 is 1500", () => {
    const inv = bill({ lineItems: [line("Overage usage", "1", "2000.00", "2000.00"), line("Prepaid balance 1.500", "1", "0.00", "0.00")], total: "2000.00" });
    expect(usageFindings(inv, ctx)[0].amountAtRisk).toBe("1500.00");
  });
  it("'1,250.00' is accepted as 1250.00", () => {
    expect(cleanNicheTerms({ usage: { prepaidBalance: "1,250.00" } })?.usage?.prepaidBalance).toBe("1250.00");
  });
  it("a rejected typed field is reported", () => {
    const r = cleanNicheTermsReport({ usage: { prepaidBalance: "abc", prepaidUnits: "5" }, hospitality: { country: "DEU" } });
    expect(r.dropped).toEqual(["usage.prepaidBalance", "hospitality.country"]);
    expect(r.terms?.usage?.prepaidUnits).toBe("5");
  });
});
