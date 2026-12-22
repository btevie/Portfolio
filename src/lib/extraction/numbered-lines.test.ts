import { describe, expect, it } from "vitest";
import { duplicateLineRule } from "../audit/rules/duplicates";
import { parseText } from "./parsers";
import { normalizeDescription } from "../audit/normalize";

const bill = (total: string, ...rows: string[]) => ["Vendor: Nimbus Cloud", "Invoice: NC-1", "Date: 2026-12-01", "Due: 2026-12-15", "Currency: EUR", "Subtotal: 3114.31", "Tax: 654.01", "Tax rate: 21", `Total: ${total}`, ...rows].join("\n");
const PIPE = [
  "1. Dedicated Compute Cluster | 1 | 600.00 | 600.00",
  "2. Object Storage | 1 | 500.00 | 500.00",
  "3. Dedicated Compute Cluster | 1 | 600.00 | 600.00",
  "4. Support Hours | 7 | 48.35 | 348.45",
  "5. Managed Database | 1 | 1016.86 | 1016.86",
  "6. Priority Routing Surcharge | 1 | 49.00 | 49.00 | fee",
];
const LOOSE = `Nimbus Cloud
Invoice NC-1
Date 2026-12-01
1. Dedicated Compute Cluster 1 x 600.00 = 600.00
2. Object Storage 1 x 500.00 = 500.00
3. Dedicated Compute Cluster 1 x 600.00 = 600.00
4. Support Hours 7 x 48.35 = 348.45
5. Managed Database 1 x 1016.86 = 1016.86
6. Priority Routing Surcharge 1 x 49.00 = 49.00
Subtotal €3,114.31
VAT 21% €654.01
Total due €3,768.32`;

describe("numbered lines and fees inside the subtotal", () => {
  for (const [name, text] of [["pipe format", bill("3768.32", ...PIPE)], ["pasted text", LOOSE]]) {
    it(`${name}: drops row numbers, counts the surcharge once, finds the repeat`, () => {
      const r = parseText(text, "EUR");
      expect(r.lines.map((l) => l.description)).toEqual(["Dedicated Compute Cluster", "Object Storage", "Dedicated Compute Cluster", "Support Hours", "Managed Database", "Priority Routing Surcharge"]);
      expect(r.fees).toBe("0.00");
      expect(r.subtotal).toBe("3114.31");
      expect(r.lines[3]).toMatchObject({ quantity: "7", unitPrice: "48.35", total: "348.45" });
      const inv = { ...r, id: "x", vendorId: "v", lineItems: r.lines.map((l, i) => ({ ...l, id: `l${i}` })) };
      const found = duplicateLineRule(inv as never, { config: { roundingTolerance: "0.02" } } as never);
      expect(found.map((f) => f.title)).toEqual([expect.stringContaining("Dedicated Compute Cluster")]);
    });
  }

  it("keeps a fee that the total really adds on top of a subtotal already containing it", () => {
    const r = parseText(bill("3817.32", ...PIPE), "EUR");
    expect(r.fees).toBe("49.00");
  });

  it("leaves numbers that are part of the name", () => {
    const r = parseText("Vendor: A\n1. Quartal Wartung | 1 | 10.00 | 10.00\n2. Quartal Wartung | 1 | 10.00 | 10.00", "EUR");
    expect(r.lines[0].description).toBe("1. Quartal Wartung");
  });
});

describe("part of a numbered bill, and a column heading in the name", () => {
  const month = (rows: string[]) => parseText(["Vendor: Nimbus Cloud", "Date: 2026-12-01", "Currency: EUR", ...rows].join("\n"), "EUR").lines.map((l) => l.description);
  it("drops numbers that skip, and the trailing — Qty", () => {
    expect(month(["2. Kubernetes Control Plane — Qty | 1 | 100.00 | 100.00", "5. Compute Cluster (vCPU-64) — Qty | 1 | 840.00 | 840.00"])).toEqual(["Kubernetes Control Plane", "Compute Cluster (vCPU-64)"]);
  });
  it("matches a line across months and across stored bills", () => {
    expect(normalizeDescription("2. Managed Kubernetes Control Plane — Qty")).toBe(normalizeDescription("Managed Kubernetes Control Plane"));
  });
  it("keeps what is part of the name", () => {
    expect(normalizeDescription("1. Quartal Wartung")).not.toBe(normalizeDescription("2. Quartal Wartung"));
    expect(normalizeDescription("1.5 TB storage")).toBe("1 5 tb storage");
    expect(normalizeDescription("Minimum qty")).toBe("minimum qty");
  });
});

describe("two VAT rates on one bill", () => {
  const head = "Vendor: Venue BV\nDate: 2026-12-01\nCurrency: EUR\n";
  const rows = "Catering buffet (9% BTW) | 40 | 25.00 | 1000.00\nVenue hire (21% BTW) | 1 | 500.00 | 500.00";
  it("keeps the rate written on the line, even under a single header rate", () => {
    const r = parseText(`${head}Tax rate: 21%\n${rows}`, "EUR");
    expect(r.lines.map((l) => [l.description, l.taxRate])).toEqual([["Catering buffet", "9"], ["Venue hire", "21"]]);
    expect(r.taxRate).toBeUndefined();
  });
  it("applies no rate when the header names two and the lines say nothing", () => {
    const r = parseText(`${head}Tax rate: 21% + 9%\nA | 1 | 10.00 | 10.00`, "EUR");
    expect([r.taxRate, r.lines[0].taxRate]).toEqual([undefined, undefined]);
  });
});
