import { describe, expect, it } from "vitest";
import { auditAll, vendorStats } from "../data/selectors";
import { createSeedState } from "../data/seed";
import { buildInsights } from "./insights";

const state = createSeedState();
const insights = buildInsights(state, auditAll(state), vendorStats(state, auditAll(state)));
const get = (id: string) => insights.find((i) => i.stat.vendor.id === id)!;

describe("vendor change vs typical", () => {
  it("Brightline: €74.42 vs €65.34 is +13.9%, explained by a new fee", () => {
    const i = get("v-brightline");
    expect(i.typical!.toFixed(2)).toBe("65.34");
    expect(i.latest!.total).toBe("74.42");
    expect(i.pctVsTypical).toBe(13.9);
    expect(i.components.map((c) => c.kind)).toEqual(["fees"]);
    expect(i.components[0].amount.toFixed(2)).toBe("9.08");
  });
  it("Stackly: €150.04 vs €137.94 is +8.8%, explained by a line-total mismatch, not a rate change", () => {
    const i = get("v-stackly");
    expect(i.pctVsTypical).toBe(8.8);
    expect(i.components.map((c) => c.kind)).toEqual(["mismatch"]);
    expect(i.components[0].amount.toFixed(2)).toBe("12.10");
  });
  it("components always add up to the total difference", () => {
    for (const i of insights) {
      if (!i.latest || !i.typical) continue;
      const parts = i.components.reduce((a, c) => a.plus(c.amount), i.typical.minus(i.typical));
      expect(Math.abs(parts.toNumber() - (Number(i.latest.total) - i.typical.toNumber()))).toBeLessThan(0.03);
    }
  });
  it("Northwind is a unit-price increase; Lumen is usage-driven", () => {
    expect(get("v-northwind").components[0].kind).toBe("rate");
    expect(get("v-lumen").components.find((c) => c.kind === "volume")).toBeTruthy();
  });
});
