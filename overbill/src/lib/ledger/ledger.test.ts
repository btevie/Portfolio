import { describe, expect, it } from "vitest";
import { createSeedState } from "../data/seed";
import { canonical, sha256Hex } from "../state-ledger";
import type { AppState, Invoice } from "../types";
import { evidenceExport, lineageFor } from "./lineage";
import { auditAll } from "../data/selectors";
import { billPosition } from "./position";
import { ratesOn } from "./rates";
import { closeDrift, closeSnapshot } from "./snapshot";
import { ledger } from "../engine/ledger";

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
    const s = createSeedState();
    const { sha256, ...body } = JSON.parse(evidenceExport(s, s.invoices[0], [], "2026-12-15"));
    expect(sha256).toBe(sha256Hex(canonical(body)));
  });
});

describe("demo data", () => {
  it("traces every demo finding without throwing", () => {
    const s = createSeedState();
    for (const inv of s.invoices.filter((i) => !i.isCredit))
      for (const f of auditAll(s)[inv.id]?.findings ?? []) expect(lineageFor(s, inv, f).lines.length).toBeGreaterThan(0);
  });
});

describe("review fixes", () => {
  const credit = (total = "100.00") => bill("c", { isCredit: true, number: "CN-1", date: "2026-11-05", total });
  const events = (e: object, relatedInvoiceId?: string) => ({ credits: [{ creditId: "c", relatedInvoiceId, events: [{ id: "e", at: "", text: "", amount: "100.00", ...e }] }] }) as unknown as Partial<AppState>;
  it("counts an auto-matched credit once", () => {
    const applied = state([bill("a"), credit()], events({ kind: "applied", invoiceId: "a" }));
    expect(billPosition(applied, applied.invoices[0]).credited).toBe("100.00");
    const refunded = state([bill("a", { paymentStatus: "paid" }), credit()], events({ kind: "refunded" }));
    expect(billPosition(refunded, refunded.invoices[0]).overpaid).toBe("0.00");
  });
  it("keeps two identical payments in one statement", () => {
    const line = { date: "2026-11-09", ref: "A-1", description: "payment", amount: "100.00", kind: "payment" as const };
    const st = [{ id: "s", vendorId: "v", label: "", currency: "EUR", lines: [{ id: "1", ...line }, { id: "2", ...line }] }];
    const paid = bill("a", { paymentStatus: "paid" });
    expect(billPosition(state([paid]), paid, st).conflicts).toMatchObject([{ kind: "statement_payment_unrecorded", amount: "100.00" }]);
  });
  it("gives the same snapshot whatever order bills are stored in", () => {
    const a = bill("z", { date: "2026-10-31" }), b = bill("b", { date: "2026-11-02", createdAt: 2 });
    expect(closeSnapshot(state([a, b]), "2026-10")).toEqual(closeSnapshot(state([b, a]), "2026-10"));
  });
  it("keeps three-decimal currencies exact", () => {
    const k = bill("a", { currency: "KWD", total: "10.125" });
    expect(billPosition(state([k]), k).outstanding).toBe("10.125");
  });
  it("keeps the hash valid when names are hidden", () => {
    const s = createSeedState();
    const { sha256, ...body } = JSON.parse(evidenceExport(s, s.invoices[0], [], "2026-12-15", [], true));
    expect(sha256).toBe(sha256Hex(canonical(body)));
    expect(body.position.invoiceId).toBe(s.invoices[0].id);
    expect(JSON.stringify(body)).not.toContain(s.invoices[0].vendorName);
  });
});

describe("coderabbit review fixes", () => {
  it("reports a currency change after sign-off as drift", () => {
    const eur = bill("a"), kwd = { ...eur, currency: "KWD" as const };
    expect(closeDrift(closeSnapshot(state([eur]), "2026-11"), closeSnapshot(state([kwd]), "2026-11")).length).toBeGreaterThan(0);
  });
  it("keeps three-decimal precision in the evidence export", () => {
    const k = bill("a", { currency: "KWD", total: "10.125" });
    const out = JSON.parse(evidenceExport(state([k]), k, [], "2026-12-15"));
    expect([out.total, out.position.billed]).toEqual(["10.125", "10.125"]);
  });
  it("does not let a simulated credit reduce a real bill's balance", () => {
    const sim = bill("c", { isCredit: true, number: "CN-9", total: "20.00", extraction: "mock" });
    const s = state([bill("a"), sim], { credits: [{ creditId: "c", relatedInvoiceId: "a", events: [{ id: "e", at: "", text: "", amount: "20.00", kind: "applied", invoiceId: "a" }] }] } as unknown as Partial<AppState>);
    expect(ledger(s).get("a")!.open).toBe("100.00");
  });
});
