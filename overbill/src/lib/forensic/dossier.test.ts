import { describe, expect, it } from "vitest";
import { bill, line, stateWith } from "../pro/fixtures";
import type { RecoveryRecord } from "../types";
import { auditContract } from "./contract-audit";
import { duplicateCharges } from "./cross-entity";
import { buildDossier, dossierHtml, dossierJson, thresholdFor } from "./dossier";
import { scanRails } from "./rail-signals";

const vendorOf = (st: ReturnType<typeof stateWith>) => st.vendors[0];
const big = bill({ id: "big", date: "2026-11-01", total: "20000.00", lineItems: [line("Compute hours", "10000", "2.00", "20000.00")], origin: { file: "inv-big.pdf", read: "pdf", snippets: [{ field: "line", text: "Compute hours  10000 x 2.00  20000.00" }, { field: "total", text: "Total 20000.00 EUR" }] } });
const terms = { currency: "EUR", caps: [{ id: "c1", match: "compute", maxUnitPrice: "1.50" }] };

function build(over: Partial<ReturnType<typeof stateWith>> = {}) {
  const state = stateWith([big], { forensic: { terms: { "v-t": terms } }, ...over });
  const breaches = auditContract(vendorOf(state), terms, state.invoices);
  return { state, dossier: buildDossier({ state, today: "2026-12-16", breaches }) };
}

describe("dossier", () => {
  it("includes a high-value breach with exact minor-unit math, baseline and snippets", () => {
    const { dossier } = build();
    expect(dossier.items).toHaveLength(1);
    const it = dossier.items[0];
    expect(it).toMatchObject({ source: "contract", claimMinor: "500000", expectedMinor: "1500000", actualMinor: "2000000", status: "not_started", outstandingMinor: "500000", recoveredMinor: "0" });
    expect(it.math[0]).toContain("500000");
    expect(it.baselines[0]).toContain("1.50");
    expect(it.snippets.some((s) => s.file === "inv-big.pdf" && s.text.includes("10000"))).toBe(true);
    expect(dossier.totals).toEqual([{ currency: "EUR", claimMinor: "500000", recoveredMinor: "0", outstandingMinor: "500000" }]);
  });
  it("leaves out discrepancies below the high-value limit, which the person can change", () => {
    const small = bill({ id: "s", total: "100.00", lineItems: [line("Compute hours", "50", "2.00", "100.00")] });
    const state = stateWith([small], { forensic: { terms: { "v-t": terms } } });
    const breaches = auditContract(vendorOf(state), terms, state.invoices);
    expect(breaches).toHaveLength(1);
    expect(buildDossier({ state, today: "2026-12-16", breaches }).items).toEqual([]);
    const low = { ...state, forensic: { ...state.forensic, highValue: { EUR: "10" } } };
    expect(thresholdFor(low, "EUR")).toBe(BigInt(1000));
    expect(buildDossier({ state: low, today: "2026-12-16", breaches }).items).toHaveLength(1);
  });
  it("reads recovery status and money received from the linked case", () => {
    const rec: RecoveryRecord = { id: "r1", vendorId: "v-t", vendorName: "Test Vendor BV", invoiceId: "big", title: "t", amount: "5000.00", currency: "EUR", status: "credit_issued", notes: "", createdAt: "2026-11-05", updatedAt: "2026-11-20", recoveredAmount: "1250.50" };
    const { dossier } = build({ recovery: [rec] });
    expect(dossier.items[0]).toMatchObject({ status: "credit_issued", caseId: "r1", recoveredMinor: "125050", outstandingMinor: "374950" });
  });
  it("keeps currencies apart and never merges totals", () => {
    const usd = bill({ id: "u", currency: "USD", date: "2026-11-02", total: "30000.00", lineItems: [line("Compute hours", "10000", "3.00", "30000.00")] });
    const state = stateWith([big, usd], { forensic: { terms: { "v-t": terms } } });
    const t2 = { ...terms, currency: "USD", caps: [{ id: "c2", match: "compute", maxUnitPrice: "2.00" }] };
    const breaches = [...auditContract(vendorOf(state), terms, [big]), ...auditContract(vendorOf(state), t2, [usd])];
    expect(buildDossier({ state, today: "2026-12-16", breaches }).totals.map((t) => `${t.currency}:${t.claimMinor}`)).toEqual(["EUR:500000", "USD:1000000"]);
  });
  it("adds cross-entity claims and paid bills with changed payment details", () => {
    const a = bill({ id: "a", number: "D-1", date: "2026-11-01", total: "900.00", lineItems: [line("Seats", "1", "900.00", "900.00")] });
    const b = bill({ id: "b", number: "D-1", date: "2026-11-02", total: "900.00", lineItems: [line("Seats", "1", "900.00", "900.00")] });
    const cross = duplicateCharges([{ id: "hq", name: "HQ", currency: "EUR", invoices: [a], vendors: [] }, { id: "sub", name: "Sub", currency: "EUR", invoices: [b], vendors: [] }]);
    const state = stateWith([a]);
    const d = buildDossier({ state, today: "2026-12-16", cross, entities: [{ id: "sub", name: "Sub", currency: "EUR", invoices: [b], vendors: [] }] });
    expect(d.items[0]).toMatchObject({ source: "cross_entity", claimMinor: "90000", entityName: "HQ / Sub" });

    const hist = ["2026-07-01", "2026-08-01", "2026-09-01"].map((date, k) => bill({ id: `p${k}`, date, paymentStatus: "paid", total: "1000.00", lineItems: [line("Retainer", "1", "1000.00", "1000.00")], payDetails: { iban: "NL91ABNA0417164300" }, createdAt: k }));
    const bad = bill({ id: "bad", date: "2026-10-01", paymentStatus: "paid", total: "1000.00", lineItems: [line("Retainer", "1", "1000.00", "1000.00")], payDetails: { iban: "NL86ABNA0417164390" }, createdAt: 9 });
    const s2 = stateWith([...hist, bad]);
    const rails = scanRails(s2.invoices, s2.vendors);
    const r = buildDossier({ state: s2, today: "2026-12-16", rails });
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ source: "rail", claimMinor: "100000" });
  });
  it("is deterministic and exports escaped HTML plus canonical JSON", () => {
    const { state, dossier } = build();
    expect(buildDossier({ state, today: "2026-12-16", breaches: auditContract(vendorOf(state), terms, state.invoices) }).fingerprint).toBe(dossier.fingerprint);
    const json = dossierJson(dossier);
    expect(JSON.parse(json).items[0].claimMinor).toBe("500000");
    const html = dossierHtml({ ...dossier, items: [{ ...dossier.items[0], title: "<script>alert(1)</script>" }] }, state);
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("Exact arithmetic");
    expect(html).toContain("5000.00 EUR");
    expect(html).toContain(dossier.fingerprint);
  });
});
