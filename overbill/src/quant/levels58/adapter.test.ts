import { describe, expect, it } from "vitest";
import type { AppState, Invoice } from "../../lib/types";
import { history, inference, obligations, regimeAndRecovery, tailAndForensics, timeSeries } from "./index";

const bill = (i: number, total: string, extra: Partial<Invoice> = {}): Invoice => ({
  id: `b${i}`, vendorId: "v", vendorName: "Vendor", number: `N${i}`, date: `2026-${String(i).padStart(2, "0")}-05`, dueDate: "2026-12-31", currency: "EUR",
  lineItems: [{ id: `l${i}`, kind: "item", description: "Service", quantity: "1", unitPrice: total, total }],
  subtotal: total, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total, paymentStatus: "unpaid", source: "upload", createdAt: i, ...extra,
});

describe("levels 5 to 8 on saved bills", () => {
  const all = [1, 2, 3, 4, 5, 6, 7].map((i) => bill(i, "100.10")), now = all[6];
  it("uses only earlier, live, same-currency bills", () => {
    const noise = [bill(8, "1.00"), bill(3, "5.00", { id: "c", isCredit: true }), bill(3, "5.00", { id: "g", currency: "USD" }), bill(3, "5.00", { id: "x", voided: { on: "2026-03-06" } })];
    expect(history(now, [...all, ...noise]).map((i) => i.id)).toEqual(["b1", "b2", "b3", "b4", "b5", "b6"]);
    expect(history(now, [...all, bill(7, "100.10", { id: "again", createdAt: 0 })]).some((i) => i.id === "again")).toBe(false);
  });
  it("keeps exact cents end to end", () => {
    const r = inference(now, all);
    expect(r).toMatchObject({ n: 6, current: 10010, boot: { point: 10010, lo: 10010, hi: 10010 } });
    expect(timeSeries(now, all).band?.shape).toBe("usual");
    expect(obligations(now, all)).toEqual([{ name: "v", history: Array(7).fill(10010) }]);
    const t = tailAndForensics(now, all);
    expect(t.lines).toMatchObject([{ cents: 10010, flagged: false }]);
    expect(t.benford).toBeNull();
    expect(t.shock?.at99.es).toBe(0);
  });
  it("handles a first bill and nothing in dispute", () => {
    const one = bill(1, "50.00");
    expect(inference(one, [one])).toMatchObject({ n: 0, boot: null, shift: null, yearly: null, nig: null });
    expect(timeSeries(one, [one]).band).toBeNull();
    const state = { invoices: [one], recovery: [] } as unknown as AppState;
    expect(regimeAndRecovery(one, state, [], "2026-12-22")).toMatchObject({ regime: null, value: null });
  });
});
