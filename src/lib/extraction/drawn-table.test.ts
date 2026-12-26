import { describe, expect, it } from "vitest";
import { parseText } from "./parsers";

describe("tables drawn with bars", () => {
  it("reads one with column names and Dutch figures to the cent", () => {
    const e = parseText("Acme B.V.\nFactuur nr: A-1\nDatum: 25-11-2026\n| Description | Qty | Price | Amount |\n|---|---|---|---|\n| Electricity | 1 | 3.858,15 | 3.858,15 |\n| Netbeheerkosten | 18 | 5,66 | 101,88 |\nSubtotaal: 3.960,03\nBTW 21%: 831,61\nTotaal te betalen: €4.791,64", "EUR");
    expect(e.lines.map((l) => l.total)).toEqual(["3858.15", "101.88"]);
    expect([e.subtotal, e.taxAmount, e.total]).toEqual(["3960.03", "831.61", "4791.64"]);
  });
  it("skips column names in Overbill's own format", () => {
    const e = parseText("Vendor: Acme\ndescription | quantity | unit price | total\nHosting | 2 | 10.00 | 20.00\nTotal: 20.00", "EUR");
    expect(e.lines).toHaveLength(1);
    expect(e.total).toBe("20.00");
  });
});
