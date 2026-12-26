import { describe, expect, it } from "vitest";
import { ALL_RULES_DATA, EIGEN_RISICO_DATA, GAS_PRICE_DATA, INFLATION_DATA, INTEREST_DATA, lookupYear, staleEntries } from "./index";

/** Fixed reference so the test is deterministic. Bump it only when the data is re-verified. */
const REFERENCE = "2026-12-14";

describe("rules-data freshness", () => {
  it("every entry is complete", () => {
    for (const e of ALL_RULES_DATA) {
      expect(e.sourceUrl).toMatch(/^https:\/\//);
      if ("euSourceUrl" in e) expect(e.euSourceUrl).toMatch(/^https:\/\//);
      expect(e.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(e.year).toBeGreaterThan(2000);
    }
  });
  it("no entry is older than 12 months from the reference date", () => {
    expect(staleEntries(REFERENCE)).toEqual([]);
  });
  it("staleEntries detects old data", () => {
    expect(staleEntries("2028-01-01").length).toBe(ALL_RULES_DATA.length);
    expect(staleEntries("2027-11-29")).toEqual([]);
    expect(staleEntries("2027-11-30").length).toBe(ALL_RULES_DATA.length - INFLATION_DATA.length - INTEREST_DATA.length); // interest was checked later
  });
  it("lookupYear never silently reuses an older year", () => {
    expect(lookupYear(INFLATION_DATA, 2025)).toMatchObject({ stale: false, entry: { nlCbs: 3.3, euHicp: 2.1 } });
    expect(lookupYear(INFLATION_DATA, 2026)).toMatchObject({ stale: true, entry: { year: 2025 } });
    expect(lookupYear(INFLATION_DATA, 2027)).toMatchObject({ stale: true, entry: { year: 2025 } });
    expect(lookupYear(INFLATION_DATA, 2010)).toEqual({ entry: null, stale: false });
    expect(lookupYear(EIGEN_RISICO_DATA, 2026).entry?.amountEur).toBe("385");
  });
});
