import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "@/lib/audit/types";
import { actions, getSnapshotState, loadTariffProofs } from "@/lib/data/store";
import { createSeedState } from "@/lib/data/seed";
import type { Invoice } from "@/lib/types";
import { creepFindings } from "./creepFindings";

const inv = (n: number, price: string, description = "Cloud seats"): Invoice => ({
  id: `i${n}`, vendorId: "v", vendorName: "V", number: `${n}`, date: `2026-${String(n).padStart(2, "0")}-01`, dueDate: `2026-${String(n).padStart(2, "0")}-15`, currency: "EUR",
  lineItems: [{ id: `l${n}`, description, quantity: "10", unitPrice: price, total: `${(Number(price) * 10).toFixed(2)}`, kind: "item" }],
  subtotal: "0", discounts: "0", fees: "0", taxAmount: "0", total: `${(Number(price) * 10).toFixed(2)}`, paymentStatus: "unpaid", source: "demo", createdAt: n,
} as Invoice);
const run = (prices: string[], description?: string) => {
  const all = prices.map((p, i) => inv(i + 1, p, description));
  return creepFindings(all[all.length - 1], { today: "2026-12-01", invoices: all, contractRates: [], config: DEFAULT_CONFIG });
};

describe("creep on the bill", () => {
  it("reports small unit-price rises that add up, with no money claimed", () => {
    const [f] = run(["10.00", "10.00", "10.00", "10.20", "10.40", "10.60", "10.80"]);
    expect(f.title).toContain("up 8.0% per unit");
    expect(f.amountAtRisk).toBe("0.00");
  });
  it("is quiet on a flat price, a jump, or a line with a printed period", () => {
    expect(run(["10.00", "10.00", "10.00", "10.00", "10.00", "10.00"])).toEqual([]);
    expect(run(["10.00", "10.00", "10.00", "10.00", "12.00"])).toEqual([]);
    expect(run(["10.00", "10.00", "10.00", "10.20", "10.40", "10.60", "10.80"], "Seats 1 Jan 2026 - 31 Jan 2026")).toEqual([]);
  });
  it("is quiet on a price that wobbles up and down", () => {
    expect(run(["56.98", "58.97", "56.41", "57.16", "56.58", "58.12", "58.67", "57.28", "59.36", "59.54", "58.89", "58.89"])).toEqual([]);
  });
  it("leaves the tariff engine unloaded until a tariff exists", async () => {
    await expect(loadTariffProofs(createSeedState())).resolves.toBeUndefined();
  });
});

describe("tariff receipt, loaded on demand", () => {
  it("is still attached to a dispute on a bill with a declared tariff", async () => {
    const seed = createSeedState(), vendor = seed.vendors[0], bill = seed.invoices.find((i) => i.vendorId === vendor.id && !i.isCredit)!;
    const tariff = { match: bill.lineItems[0].description, currency: bill.currency, included: "0", tiers: [{ price: "0.01" }] };
    actions.restore(JSON.stringify({ ...seed, vendors: seed.vendors.map((v) => (v.id === vendor.id ? { ...v, contract: { ...v.contract, tariffs: [tariff] } } : v)) }));
    await loadTariffProofs(getSnapshotState());
    const rec = actions.addRecovery({ vendorId: vendor.id, vendorName: vendor.name, invoiceId: bill.id, title: "t", amount: "1.00", currency: bill.currency, notes: "" });
    expect(rec.tariffProof?.scope).toBeDefined();
  });
});
