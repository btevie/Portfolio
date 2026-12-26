import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";
import { reviewReconcile } from "./extraction/reconcile";
import { forecastFromMonths, overlappingCoverage, type MonthPoint } from "./analytics";
import type { Invoice } from "./types";

const month = (m: string, total: number): MonthPoint => ({ month: m, total, invoiceIds: [], flaggedIds: [], flagged: false });
const year = Array.from({ length: 8 }, (_, i) => month(`2026-0${i + 1}`, 100));

describe("forecastFromMonths", () => {
  it("leaves the running month out of the fit", () => {
    const f = forecastFromMonths([...year, month("2026-09", 5)], "2026-09-02");
    expect(f.through).toBe("2026-08");
    expect(f.points!.map((p) => Math.round(p.mean))).toEqual([100, 100, 100, 100, 100, 100]);
  });
  it("starts from this month when the latest bill is older", () => {
    const f = forecastFromMonths(year, "2026-12-15");
    expect(f.points![0].step).toBe(4); // August + 4 = December
    expect(f.points).toHaveLength(6);
  });
  it("gives no estimate from very old or too little history", () => {
    expect(forecastFromMonths(year, "2029-01-01")).toMatchObject({ points: null, stale: true });
    expect(forecastFromMonths(year.slice(0, 5), "2026-06-01")).toMatchObject({ points: null, months: 5 });
  });
});

describe("overlapping cover", () => {
  const bill = (vendorId: string, description: string) => ({ id: vendorId, vendorId, vendorName: vendorId, date: "2026-11-01", lineItems: [{ description }] }) as unknown as Invoice;
  it("does not read the word max as a streaming service", () => {
    expect(overlappingCoverage([bill("a", "Netflix"), bill("b", "Data max 5 GB")])).toEqual([]);
    expect(overlappingCoverage([bill("a", "Netflix"), bill("b", "HBO Max")])).toHaveLength(1);
  });
});

describe("server login gate", () => {
  it("lets signed-out visitors reach the funnel counter and the offline page", () => {
    const before = process.env.OVERBILL_SERVER_AUTH;
    process.env.OVERBILL_SERVER_AUTH = "1";
    try {
      const go = (path: string) => proxy(new NextRequest(`http://localhost${path}`)).headers.get("location");
      expect(go("/api/funnel")).toBeNull();
      expect(go("/offline.html")).toBeNull();
      expect(go("/dashboard")).toContain("/log-in");
    } finally {
      if (before === undefined) delete process.env.OVERBILL_SERVER_AUTH; else process.env.OVERBILL_SERVER_AUTH = before;
    }
  });
});

describe("the review screen's sum", () => {
  const bill = (total: string) => ({ lines: [{ description: "Hosting", quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" as const }], discounts: "0.00", taxAmount: "21.00", total, date: "2026-10-01", dueDate: "2026-10-20", currency: "EUR" });
  it("never says a bill adds up when it is a cent or two out", () => {
    expect(reviewReconcile(bill("121.00")).status).toBe("ok");
    expect(reviewReconcile(bill("121.01"))).toMatchObject({ status: "off", difference: "0.01" });
    expect(reviewReconcile(bill("120.98"))).toMatchObject({ status: "off", difference: "-0.02" });
  });
});
