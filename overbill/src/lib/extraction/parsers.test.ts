import { describe, expect, it } from "vitest";
import { analyzeCsv } from "./csv-map";
import { CSV_TEMPLATE, isSampleCsv, parseCsv, SAMPLE_OVERCHARGED_CSV } from "./parsers";

describe("CSV import", () => {
  it("the downloadable template parses cleanly with decimal-string money", () => {
    const r = parseCsv(CSV_TEMPLATE, "EUR");
    expect(r.lines).toHaveLength(2);
    expect(r.lines[1].kind).toBe("fee");
    expect(r.total).toBe("65.34");
    expect(r.vendorName).toBe("Example Telecom");
  });

  it("our own CSV files need no column matching", () => {
    for (const csv of [CSV_TEMPLATE, SAMPLE_OVERCHARGED_CSV]) expect(analyzeCsv(csv, {})).toMatchObject({ status: "ready", basis: "exact" });
  });

  it("the sample overcharged CSV carries exactly its planted problems", () => {
    const r = parseCsv(SAMPLE_OVERCHARGED_CSV, "EUR");
    expect(r.lines.map((l) => l.total)).toEqual(["49.00", "48.00", "4.95"]);
    expect(r.total).toBe("123.36");
    expect(isSampleCsv(SAMPLE_OVERCHARGED_CSV.replace(/\n/g, "\r\n"))).toBe(true);
    expect(isSampleCsv(SAMPLE_OVERCHARGED_CSV.replace("4.95", "5.95"))).toBe(false);
  });

  it("reports every bad row at once, not just the first", () => {
    const csv = "description,quantity,unit_price\nA,1,10.00\nB,x,5\nC,2,\nD,1,4";
    expect(() => parseCsv(csv, "EUR")).toThrow(/Row 3.*Row 4/);
  });
});
