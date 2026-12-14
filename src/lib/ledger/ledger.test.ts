import { describe, expect, it } from "vitest";
import { seedState } from "../data/seed";
import { canonical, sha256Hex } from "../state-ledger";
import type { AppState, Invoice } from "../types";
import { evidenceExport } from "./lineage";
import { billPosition } from "./position";
import { ratesOn } from "./rates";
import { closeDrift, closeSnapshot } from "./snapshot";

const bill = (id: string, over: Partial<Invoice> = {}): Invoice => ({ id, vendorId: "v", vendorName: "Acme", number: "A-1", date: "2026-11-01", dueDate: "2026-12-01", currency: "EUR",
  lineItems: [{ id: "l1", description: "Hosting", quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" }], subtotal: "100.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "100.00", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...over });
const state = (invoices: Invoice[], extra: Partial<AppState> = {}) => ({ invoices, credits: [], recovery: [], vendors: [], contractRates: [], decisions: {}, ...extra }) as unknown as AppState;
const kinds = (s: AppState, i: Invoice) => billPosition(s, i).conflicts.map((c) => c.kind);

describe("money trail", () => {
  it("warns before paying a re-sent copy, and after paying both", () => {
    const a = bill("a", { paymentStatus: "paid" }), b = bill("b", { createdAt: 2 });
    expect(kinds(state([a, b]), b)).toContain("copy_already_paid");
    const both = state([a, { ...b, paymentStatus: "paid" }]);
    expect(billPosition(both, a).conflicts[0]).toMatchObject({ kind: "paid_twice", amount: "100.00" });
  });
  it("nets a credit note before and after payment", () => {
    const credit = bill("c", { isCredit: true, number: "CN-1", date: "2026-11-05", total: "30.00" });
    const link = { credits: [{ creditId: "c", relatedInvoiceId: "a", events: [] }] } as unknown as Partial<AppState>;
    const open = state([bill("a"), credit], link);
    expect(billPosition(open, open.invoices[0]).outstanding).toBe("70.00");
    const paid = state([bill("a", { paymentStatus: "paid" }), credit], link);
    expect(billPosition(paid, paid.invoices[0])).toMatchObject({ overpaid: "30.00" });
  });
  it("spots a statement payment that was never recorded, once across two statements", () => {
    const line = { id: "l1", date: "2026-11-09", ref: "A-1", description: "payment", amount: "100.00", kind: "payment" as const };
    const st = [1, 2].map((n) => ({ id: `s${n}`, vendorId: "v", label: "", currency: "EUR", lines: [line] }));
    const p = billPosition(state([bill("a")]), bill("a"), st);
    expect(p.conflicts).toMatchObject([{ kind: "statement_payment_unrecorded", amount: "100.00" }]);
  });
});

describe("dated rates", () => {
  const r = (id: string, validFrom?: string, validTo?: string) => ({ id, vendorId: "v", match: "host", unitPrice: "1.00", unit: "u", currency: "EUR", validFrom, validTo });
  it("includes both ends and prefers the newest start", () => {
    const all = [r("open"), r("old", "2026-01-01", "2026-10-31"), r("new", "2026-11-01")];
    expect(ratesOn(all, "2026-10-31").map((x) => x.id)).toEqual(["old", "open"]);
    expect(ratesOn(all, "2026-11-01").map((x) => x.id)).toEqual(["new", "open"]);
  });
});

describe("close snapshot and export", () => {
  it("reports what moved since sign-off", () => {
    const then = closeSnapshot(state([bill("a")]), "2026-11");
    expect(closeDrift(then, then)).toEqual([]);
    expect(closeDrift(then, closeSnapshot(state([bill("a", { paymentStatus: "paid" })]), "2026-11"))).toContain("EUR outstanding: 100.00 → 0.00");
  });
  it("exports a file whose hash verifies", () => {
    const s = seedState();
    const { sha256, ...body } = JSON.parse(evidenceExport(s, s.invoices[0], [], "2026-12-15"));
    expect(sha256).toBe(sha256Hex(canonical(body)));
  });
});
