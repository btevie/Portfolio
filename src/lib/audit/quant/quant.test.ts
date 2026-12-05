import { describe, expect, it } from "vitest";
import type { Invoice } from "../../types";
import { duplicateLineRule } from "../rules/duplicates";
import { DEFAULT_CONFIG } from "../types";
import { cascadeOvercharge, waterfall } from "./cascade";
import { detectStep, driftFindings, theilSen } from "./drift";
import { capBreach } from "./score";
import { madZ } from "./stats";
import { packSize, shrinkflationFindings } from "./units";

const inv = (id: string, date: string, lines: [string, string][], taxRate = "21"): Invoice => {
  const net = lines.reduce((a, l) => a + Number(l[1]), 0), tax = (net * Number(taxRate)) / 100;
  return { id, vendorId: "v", vendorName: "Acme", number: id, date, dueDate: date, currency: "EUR", subtotal: net.toFixed(2), discounts: "0", fees: "0", taxAmount: tax.toFixed(2), taxRate, total: (net + tax).toFixed(2), paymentStatus: "unpaid", source: "upload", createdAt: 0,
    lineItems: lines.map(([description, total], n) => ({ id: `${id}-l${n + 1}`, description, quantity: "1", unitPrice: total, total, kind: "item" as const })) } as Invoice;
};
const ctx = (invoices: Invoice[]) => ({ today: "2026-12-05", invoices, contractRates: [], config: DEFAULT_CONFIG });

describe("duplicate math", () => {
  it("counts only the extra copies, with cascading tax", () => {
    const [f, ...rest] = duplicateLineRule(inv("a", "2026-01-01", [["Hosting", "100"], ["Hosting", "100"], ["Hosting", "100"]]), ctx([]));
    expect(rest).toHaveLength(0);
    expect(f.amountAtRisk).toBe("242.00");
  });
});
describe("MAD", () => {
  it("is unmoved by one historical spike", () => {
    const r = madZ(130, [100, 102, 98, 101, 99, 900])!;
    expect(r.median).toBe(100.5);
    expect(r.mad).toBe(1.5);
    expect(r.z).toBeCloseTo((0.6745 * 29.5) / 1.5, 6);
  });
});
describe("cascade", () => {
  it("adds percentage fees then tax", () => {
    const i = inv("c", "2026-01-01", [["Work", "200"]]);
    i.lineItems.push({ id: "fee", description: "Service fee 10%", quantity: "1", unitPrice: "20", total: "20", kind: "fee" });
    i.total = "266.20"; i.taxAmount = "46.20";
    expect(cascadeOvercharge(i, "100")).toEqual({ base: "100.00", fee: "10.00", tax: "23.10", total: "133.10" });
  });
  it("waterfall adds up", () => expect(waterfall(inv("w", "2026-01-01", [["Work", "200"]]), "121")).toEqual({ expected: "121.00", overcharge: "100.00", cascade: "21.00", billed: "242.00" }));
});
describe("drift", () => {
  it("Theil–Sen ignores an outlier", () => expect(theilSen([1, 2, 3, 400, 5, 6].map((y, x) => ({ x, y })))!.slope).toBe(1));
  it("finds a step but not noise", () => { expect(detectStep([50, 50, 50, 65, 65])).toEqual({ at: 3, before: 50, after: 65 }); expect(detectStep([50, 65, 50, 65, 50])).toBeNull(); });
  it("flags an expired promo", () => {
    const all = ["50", "50", "50", "65", "65"].map((v, n) => inv(`d${n}`, `2026-0${n + 1}-01`, [["Plan", v]]));
    expect(driftFindings(all[4], ctx(all))[0]).toMatchObject({ id: "d4:price_history:drift-step", amountAtRisk: "18.15" });
  });
});
describe("units and caps", () => {
  it("converts units", () => expect(packSize("Support 90 mins")).toMatchObject({ size: 1.5, unit: "hrs" }));
  it("flags a smaller pack at the same price", () => {
    const all = ["100 GB", "100 GB", "80 GB"].map((s, n) => inv(`u${n}`, `2026-0${n + 1}-01`, [[`Data ${s}`, "40"]]));
    expect(shrinkflationFindings(all[2], ctx(all))).toHaveLength(1);
  });
  it("computes a cap breach", () => expect(capBreach("500", "1000", "800")).toBe("300.00"));
});
