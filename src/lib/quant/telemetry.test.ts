import { describe, expect, it } from "vitest";
import type { Invoice } from "../types";
import { auditFingerprint, mathDeltas, outlierStats } from "./telemetry";

const line = (id: string, total: string) => ({ id, description: "Check-up", quantity: "1", unitPrice: total, total, kind: "item" as const });
const bill = (id: string, date: string, total: string, extra: Partial<Invoice> = {}): Invoice => ({ id, vendorId: "v", vendorName: "V", number: id, date, dueDate: date, currency: "EUR", lineItems: [line("a", total)], subtotal: total, discounts: "0", fees: "0", taxAmount: "0", total, paymentStatus: "unpaid", source: "upload", createdAt: 1, ...extra });

describe("forensic telemetry", () => {
  const history = [bill("1", "2026-01-01", "10"), bill("2", "2026-02-01", "12"), bill("3", "2026-03-01", "14")];
  it("reports median, MAD and z against earlier bills only", () => {
    const r = outlierStats(bill("4", "2026-04-01", "20"), [...history, bill("5", "2026-05-01", "999")]);
    expect(r.n).toBe(3);
    expect(r.stats?.median).toBe(12);
    expect(r.stats?.mad).toBe(2);
    expect(r.stats?.z).toBeCloseTo(2.698, 2);
  });
  it("gives no statistics with fewer than 3 earlier bills", () => {
    expect(outlierStats(history[2], history).stats).toBeNull();
  });
  it("reports math deltas and repeated lines", () => {
    const d = mathDeltas(bill("4", "2026-04-01", "20", { lineItems: [line("a", "10"), line("b", "10")], total: "21" }));
    expect(d).toMatchObject({ subtotal: "0.00", total: "1.00", linesOff: 0, repeatedLines: 1, repeatedAmount: "10.00" });
  });
  it("fingerprint is stable and changes with the bill", async () => {
    const a = await auditFingerprint(history[0], []);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await auditFingerprint({ ...history[0] }, [])).toBe(a);
    expect(await auditFingerprint(history[1], [])).not.toBe(a);
  });
});
