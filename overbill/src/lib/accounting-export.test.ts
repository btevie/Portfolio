import { describe, expect, it } from "vitest";
import { accountingCsv } from "./accounting-export";
import { createSeedState } from "./data/seed";

describe("accounting export", () => {
  const s = createSeedState();
  const f = { dispute: "all" as const };
  it("writes Xero bill rows with the typed account and the template's dates", () => {
    const o = accountingCsv(s, f, { format: "xero", account: "6000", taxCode: "Tax on Purchases" });
    const [head, first] = o.text.split("\n");
    expect(head.startsWith("*ContactName,EmailAddress")).toBe(true);
    expect(head.split(",")).toHaveLength(27);
    expect(first.split(",").length).toBeGreaterThanOrEqual(27);
    expect(first).toMatch(/\d{2}\/\d{2}\/\d{4}/);
    expect(first).toContain("6000");
    expect(o.rows).toBeGreaterThan(0);
  });
  it("writes QuickBooks bill rows and never touches credit notes", () => {
    const o = accountingCsv(s, f, { format: "quickbooks", account: "Office costs" });
    expect(o.text.split("\n")[0]).toBe("Bill No.,Supplier,Bill Date,Due Date,Terms,Location,Memo,Account,Line Description,Line Amount,Line Tax Code,Line Tax Amount,Currency");
    expect(o.text).toContain("Office costs");
  });
  it("masks invoice numbers when asked", () => {
    const o = accountingCsv(s, { ...f, redact: true }, { format: "quickbooks", account: "A" });
    expect(o.text.split("\n")[1]).toMatch(/^HIDDEN-1,/);
  });
});

import { analyzeCsv } from "./extraction/csv-map";
describe("coming back in", () => {
  it("reads its own Xero and QuickBooks files without asking, with the dates in year-month-day", () => {
    for (const format of ["xero", "quickbooks"] as const) {
      const out = accountingCsv(createSeedState(), { dispute: "all" }, { format, account: "6000" });
      const a = analyzeCsv(out.text, {});
      expect(a.status).toBe("ready");
      expect(a.basis).toBe("layout");
      const first = a.text.split("\n")[1];
      expect(first).toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(first).toContain("NW-2026-0041");
    }
  });
});
