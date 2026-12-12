import { describe, expect, it } from "vitest";
import { ageBand, buildExceptionBrief, exceptionRows, verifyBrief } from "./exception-brief";
import { scanRails } from "./rail-signals";
import type { Invoice, SignalReview, Vendor } from "../types";

const vendors = [{ id: "v1", name: "Acme" } as Vendor];
const inv = (id: string, total: string, date: string): Invoice => ({
  id, vendorId: "v1", number: `INV-${id}`, date, createdAt: Date.parse(`${date}T09:00:00.000Z`), currency: "EUR", total, subtotal: total, taxRate: "0", taxAmount: "0", lineItems: [{ id: `${id}l`, description: "Consulting", quantity: "1", unitPrice: total, total, kind: "item" }],
} as unknown as Invoice);
// Three bills, each under a 10 000 limit, within a week, together above it.
const bills = [inv("a", "4000.00", "2026-12-01"), inv("b", "4500.00", "2026-12-03"), inv("c", "3000.00", "2026-12-05")];
const scores = scanRails(bills, vendors, { forensic: { thresholds: { EUR: "5000" } } });

describe("threshold-split signal", () => {
  it("flags bills that each stay under the limit but together pass it", () => {
    expect(Object.values(scores).some((s) => s.signals.some((x) => x.kind === "split_sub_threshold"))).toBe(true);
  });
  it("does not flag bills spread beyond the window or already over the limit", () => {
    const far = [inv("a", "4000.00", "2026-10-01"), inv("b", "4500.00", "2026-11-03"), inv("c", "3000.00", "2026-12-05")];
    expect(Object.values(scanRails(far, vendors, { forensic: { thresholds: { EUR: "5000" } } })).some((s) => s.signals.some((x) => x.kind === "split_sub_threshold"))).toBe(false);
    const over = [inv("a", "6000.00", "2026-12-01"), inv("b", "6500.00", "2026-12-03")];
    expect(Object.values(scanRails(over, vendors, { forensic: { thresholds: { EUR: "5000" } } })).some((s) => s.signals.some((x) => x.kind === "split_sub_threshold"))).toBe(false);
  });
});

describe("exception ageing and brief", () => {
  it("bands by age", () => { expect([0, 6, 7, 13, 14, 40].map(ageBand)).toEqual(["new", "new", "aging", "aging", "overdue", "overdue"]); });
  it("counts days from the day the bill was added and keeps the reviewer's note", () => {
    const sig = scores.a?.sig ?? scores.b.sig;
    const key = scores.a ? "a" : "b";
    const reviews: Record<string, SignalReview> = { [key]: { sig, decision: "cleared", on: "2026-12-10", note: "Called the vendor, three real deliveries." } };
    const rows = exceptionRows(bills, vendors, scores, reviews, "2026-12-18");
    const r = rows.find((x) => x.invoiceId === key)!;
    expect(r.ageDays).toBe(key === "a" ? 17 : 15);
    expect(r.band).toBe("overdue");
    expect(r.decision).toMatchObject({ decision: "cleared", note: "Called the vendor, three real deliveries.", stillValid: true });
    expect(rows.at(-1)!.state).toBe("cleared"); // decided items sort after open ones
  });
  it("marks a review void once the signals changed", () => {
    const id = Object.values(scores).find((s) => s.requiresReview)!.invoiceId;
    const rows = exceptionRows(bills, vendors, scores, { [id]: { sig: "old", decision: "cleared", on: "2026-12-10" } }, "2026-12-18");
    const r = rows.find((x) => x.invoiceId === id)!;
    expect(r.decision?.stillValid).toBe(false);
    expect(r.state).toBe("needs_review");
  });
  it("gives a digest that is stable, input-order independent, and breaks on any edit", () => {
    const a = exceptionRows(bills, vendors, scores, undefined, "2026-12-18");
    const b = exceptionRows([...bills].reverse(), vendors, scores, undefined, "2026-12-18");
    const x = buildExceptionBrief(a, "2026-12-18"), y = buildExceptionBrief(b, "2026-12-18");
    expect(x.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(x.sha256).toBe(y.sha256);
    expect(x.text).toContain(x.sha256);
    expect(verifyBrief(x)).toBe(true);
    const forged = { ...x, body: { ...x.body, rows: x.body.rows.slice(1) } };
    expect(verifyBrief(forged)).toBe(false);
  });
});
