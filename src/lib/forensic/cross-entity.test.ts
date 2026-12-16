import { describe, expect, it } from "vitest";
import { bill, line } from "../pro/fixtures";
import type { Invoice } from "../types";
import { compareEntities, duplicateCharges, loadEntities, rateDisparities, splitBilling, type Entity } from "./cross-entity";
import { blankState } from "../pro/workspaces";
import { createSeedState } from "../data/seed";

const ent = (id: string, invoices: Invoice[], currency = "EUR"): Entity => ({ id, name: id.toUpperCase(), currency, invoices, vendors: [] });
const inv = (id: string, over: Partial<Invoice> & { unit?: string; qty?: string; desc?: string } = {}): Invoice => {
  const { unit = "100.00", qty = "1", desc = "Cloud seats", ...rest } = over;
  const total = (Math.round(Number(unit) * Number(qty) * 100) / 100).toFixed(2);
  return bill({ id, vendorName: "Globex Cloud BV", number: `G-${id}`, date: "2026-11-03", total, lineItems: [line(desc, qty, unit, total)], createdAt: Number(id.replace(/\D/g, "") || 1), ...rest });
};

describe("duplicate charges across entities", () => {
  it("finds the same invoice number billed to two entities and claims the later one", () => {
    const a = inv("a1", { number: "INV-100", date: "2026-11-03" }), b = inv("b1", { number: "inv 100", date: "2026-11-09" });
    const h = duplicateCharges([ent("hq", [a]), ent("sub", [b])]);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ kind: "duplicate_charge", claimMinor: "10000", currency: "EUR" });
    expect(h[0].refs.map((r) => r.entityId).sort()).toEqual(["hq", "sub"]);
  });
  it("matches an equal amount within five days but not further apart or in another currency", () => {
    const a = inv("a1", { number: "X1" });
    expect(duplicateCharges([ent("hq", [a]), ent("sub", [inv("b1", { number: "Y9", date: "2026-11-07" })])])).toHaveLength(1);
    expect(duplicateCharges([ent("hq", [a]), ent("sub", [inv("b1", { number: "Y9", date: "2026-11-20" })])])).toHaveLength(0);
    expect(duplicateCharges([ent("hq", [a]), ent("sub", [inv("b1", { number: "Y9", currency: "USD" })])])).toHaveLength(0);
  });
  it("ignores duplicates inside one entity (the audit already covers those) and credit notes", () => {
    expect(duplicateCharges([ent("hq", [inv("a1", { number: "Z" }), inv("a2", { number: "Z" })])])).toEqual([]);
    expect(duplicateCharges([ent("hq", [inv("a1", { number: "Z" })]), ent("sub", [inv("b1", { number: "Z", isCredit: true })])])).toEqual([]);
  });
  it("sums a cluster of three as two claims", () => {
    const h = duplicateCharges([ent("a", [inv("a1", { number: "Q1" })]), ent("b", [inv("b1", { number: "Q1", date: "2026-11-04" })]), ent("c", [inv("c1", { number: "Q1", date: "2026-11-05" })])]);
    expect(h).toHaveLength(1);
    expect(h[0].claimMinor).toBe("20000");
  });
});

describe("rate disparity", () => {
  it("uses the lowest price as the baseline and prices the gap on each entity's quantity", () => {
    const h = rateDisparities([ent("hq", [inv("a1", { unit: "10.00", qty: "50" })]), ent("sub", [inv("b1", { unit: "12.50", qty: "20" })])]);
    expect(h).toHaveLength(1);
    expect(h[0].claimMinor).toBe("5000"); // 20 × 2.50
    expect(h[0].baseline).toContain("HQ");
  });
  it("ignores gaps inside the tolerance and uses each entity's latest price", () => {
    expect(rateDisparities([ent("hq", [inv("a1", { unit: "10.00" })]), ent("sub", [inv("b1", { unit: "10.05" })])])).toEqual([]);
    const h = rateDisparities([ent("hq", [inv("a1", { unit: "10.00" })]), ent("sub", [inv("b0", { unit: "14.00", date: "2026-01-01" }), inv("b1", { unit: "10.00", date: "2026-10-01" })])]);
    expect(h).toEqual([]);
  });
});

describe("split billing across entities", () => {
  const split = [ent("hq", [inv("a1", { unit: "4800.00", number: "A" })]), ent("sub", [inv("b1", { unit: "4700.00", number: "B", date: "2026-11-05" })])];
  it("flags bills to different entities that each stay under the limit and pass it together", () => {
    const h = splitBilling(split, { EUR: "5000" });
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ kind: "split_billing", claimMinor: "0" });
    expect(h[0].detail).toContain("9500.00 EUR");
  });
  it("needs a limit and two entities", () => {
    expect(splitBilling(split, undefined)).toEqual([]);
    expect(splitBilling([ent("hq", [inv("a1", { unit: "4800.00" }), inv("a2", { unit: "4700.00", date: "2026-11-05" })])], { EUR: "5000" })).toEqual([]);
    expect(compareEntities(split, { limits: { EUR: "5000" } }).some((h) => h.kind === "split_billing")).toBe(true);
  });
});

describe("loading entities stays in the browser store", () => {
  it("reads the active books and parked workspaces, and lists unreadable ones", () => {
    const map = new Map<string, string>();
    const store = { get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
    map.set("overbill:ws-registry", JSON.stringify({ active: "main", list: [{ id: "main", name: "HQ", kind: "business", currency: "EUR", createdAt: "" }, { id: "sub", name: "Sub", kind: "client", currency: "EUR", createdAt: "" }, { id: "bad", name: "Broken", kind: "client", currency: "EUR", createdAt: "" }, { id: "gone", name: "Sealed", kind: "client", currency: "EUR", createdAt: "" }] }));
    const seed = createSeedState(), parked = { ...blankState(seed, "EUR"), invoices: [inv("p1", { number: "P" })] };
    map.set("overbill-ws:sub:overbill:v1", JSON.stringify(parked));
    map.set("overbill-ws:bad:overbill:v1", "{nope");
    const r = loadEntities(store, { ...blankState(seed, "EUR"), invoices: [inv("m1")] });
    expect(r.entities.map((e) => e.id)).toEqual(["main", "sub"]);
    expect(r.entities[1].invoices.map((i) => i.id)).toEqual(["p1"]);
    expect(r.skipped.map((s) => s.id).sort()).toEqual(["bad", "gone"]);
  });
});
