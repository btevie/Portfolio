import { describe, expect, it } from "vitest";
import { createSeedState } from "../data/seed";
import { buildInvoice } from "../extraction/build";
import { applyVendorMemory } from "../extraction/vendor-memory";
import type { ExtractedInvoice } from "../extraction/types";
import { parseStoredState } from "../data/validate-state";
import type { AppState, Invoice, Vendor } from "../types";
import { addAlias, linkSuggestions, mergeVendorRecords, resolveVendor, vendorIdentity } from "./vendor-links";

const vend = (id: string, name: string, o: Partial<Vendor> = {}): Vendor => ({ id, name, category: "Software", billing: "fixed", monitoring: { enabled: true, notify: false }, ...o });
let n = 0;
const bill = (vendorId: string, vendorName: string, o: Partial<Invoice> = {}): Invoice => {
  n++;
  return { id: `i${n}`, vendorId, vendorName, number: `N-${n}`, date: "2026-11-01", dueDate: "2026-11-30", currency: "EUR", lineItems: [], subtotal: "100.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "100.00", paymentStatus: "unpaid", source: "upload", createdAt: n, ...o };
};
const base = (): AppState => ({ ...createSeedState(), vendors: [], invoices: [], recovery: [], contractRates: [], credits: [], decisions: {} } as AppState);
const state = (vendors: Vendor[], invoices: Invoice[], extra: Partial<AppState> = {}): AppState => ({ ...base(), vendors, invoices, ...extra });

const acme = vend("v-acme", "Acme Hosting B.V.");
const card = vend("v-card", "SQ *ACMEHOST 8842");

describe("aliases", () => {
  it("resolves a document name by vendor name or by linked alias", () => {
    const v = [{ ...acme, aliases: ["SQ *ACMEHOST 8842"] }, vend("v-o", "Other Ltd")];
    expect(resolveVendor("ACME Hosting BV", v)?.id).toBe("v-acme");
    expect(resolveVendor("sq *acmehost 8842", v)?.id).toBe("v-acme");
    expect(resolveVendor("Unknown Co", v)).toBeUndefined();
    expect(resolveVendor("", v)).toBeUndefined();
  });
  it("adds an alias, and refuses blanks, repeats, another vendor's name and too many", () => {
    const all = [acme, vend("v-o", "Other Ltd", { aliases: ["OTHERPAY"] })];
    const ok = addAlias(acme, "  ACME   HOST  ", all);
    expect("vendor" in ok && ok.vendor.aliases).toEqual(["ACME HOST"]);
    expect(addAlias(acme, " ", all)).toEqual({ error: expect.stringMatching(/other name/) });
    expect(addAlias(acme, "acme hosting bv", all)).toEqual({ error: expect.stringMatching(/already linked/) });
    expect(addAlias(acme, "OtherPay", all)).toEqual({ error: expect.stringMatching(/Other Ltd already uses/) });
    expect(addAlias({ ...acme, aliases: Array.from({ length: 20 }, (_, i) => `n${i}x`) }, "one more", all)).toEqual({ error: expect.stringMatching(/at most 20/) });
  });
  it("files a bill under the vendor its alias belongs to, and says so", () => {
    const s = state([{ ...acme, aliases: ["SQ *ACMEHOST 8842"] }], []);
    const e = { vendorName: "SQ *ACMEHOST 8842", number: "1", date: "2026-11-01", dueDate: "2026-11-30", currency: "EUR", lines: [], subtotal: "10.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "10.00", lowConfidence: [], method: "text" } as ExtractedInvoice;
    const { invoice, newVendor } = buildInvoice(e, s);
    expect(newVendor).toBeUndefined();
    expect(invoice).toMatchObject({ vendorId: "v-acme", vendorName: "Acme Hosting B.V." });
    expect(invoice.readNotes?.[0]).toContain("SQ *ACMEHOST 8842");
    expect(buildInvoice({ ...e, vendorName: "ACME Hosting BV" }, s).invoice.readNotes).toBeUndefined();
  });
  it("uses the aliased vendor's last bill to fill guessed fields", () => {
    const s = state([{ ...acme, aliases: ["SQ *ACMEHOST 8842"] }], [bill("v-acme", acme.name, { currency: "USD" })]);
    const e = { vendorName: "SQ *ACMEHOST 8842", number: "1", date: "2026-12-01", dueDate: "2026-12-01", currency: "EUR", lines: [], subtotal: "1.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "1.00", lowConfidence: ["currency"], method: "text" } as ExtractedInvoice;
    expect(applyVendorMemory(e, s).currency).toBe("USD");
  });
  it("survives a save and reload", () => {
    const s = state([{ ...acme, aliases: ["SQ *ACMEHOST 8842"] }], []);
    const back = parseStoredState(JSON.stringify(s));
    expect(back?.state.vendors[0].aliases).toEqual(["SQ *ACMEHOST 8842"]);
  });
});

describe("merging vendors", () => {
  const s0 = state([acme, card], [bill("v-acme", acme.name), bill("v-card", card.name), bill("v-card", card.name)], {
    contractRates: [{ id: "r1", vendorId: "v-card", match: "hosting", unitPrice: "10.00", unit: "month", currency: "EUR" }],
    ap: { payeeBaselines: { "v-card": { iban: "NL91ABNA0417164300", confirmedOn: "2026-01-01" } } },
  });
  it("moves bills, rates and the confirmed payee across and keeps the other name as an alias", () => {
    const s = mergeVendorRecords(s0, "v-acme", "v-card");
    expect(s.vendors.map((v) => v.id)).toEqual(["v-acme"]);
    expect(s.vendors[0].aliases).toEqual(["SQ *ACMEHOST 8842"]);
    expect(s.invoices.every((i) => i.vendorId === "v-acme" && i.vendorName === acme.name)).toBe(true);
    expect(s.contractRates[0].vendorId).toBe("v-acme");
    expect(s.ap?.payeeBaselines).toEqual({ "v-acme": { iban: "NL91ABNA0417164300", confirmedOn: "2026-01-01" } });
  });
  it("keeps the kept vendor's own confirmed payee and carries over a contract it lacked", () => {
    const s = mergeVendorRecords(state([acme, { ...card, contract: { renewalDate: "2027-01-01" } }], [], { ap: { payeeBaselines: { "v-acme": { iban: "DE89370400440532013000", confirmedOn: "2026-02-01" }, "v-card": { iban: "NL91ABNA0417164300", confirmedOn: "2026-01-01" } } } }), "v-acme", "v-card");
    expect(s.ap?.payeeBaselines?.["v-acme"]?.iban).toBe("DE89370400440532013000");
    expect(Object.keys(s.ap?.payeeBaselines ?? {})).toEqual(["v-acme"]);
    expect(s.vendors[0].contract?.renewalDate).toBe("2027-01-01");
  });
  it("does nothing for unknown ids or the same vendor, and never loses a bill", () => {
    expect(mergeVendorRecords(s0, "v-acme", "v-acme")).toBe(s0);
    expect(mergeVendorRecords(s0, "v-acme", "nope")).toBe(s0);
    expect(mergeVendorRecords(s0, "v-acme", "v-card").invoices).toHaveLength(3);
  });
  it("keeps the unified history for cadence and duplicate checks: one vendor key afterwards", () => {
    const s = mergeVendorRecords(s0, "v-acme", "v-card");
    expect(new Set(s.invoices.map((i) => i.vendorName)).size).toBe(1);
  });
});

describe("link suggestions", () => {
  const pd = (o: object) => ({ payDetails: o });
  it("suggests vendors that share a tax number, strongest first, with the larger vendor kept", () => {
    const s = state([vend("a", "Acme Hosting"), vend("b", "AH Billing Services")], [
      bill("a", "Acme Hosting", pd({ taxId: "NL 8123.45.678.B01" })), bill("a", "Acme Hosting"), bill("b", "AH Billing Services", pd({ taxId: "nl812345678b01" })),
    ]);
    const [x] = linkSuggestions(s);
    expect(x).toMatchObject({ strength: "strong", keep: { id: "a" }, drop: { id: "b" } });
    expect(x.reasons[0]).toMatch(/Same tax number …8B01/);
  });
  it("flags a shared bank account as 'check', not as a sure match", () => {
    const s = state([vend("a", "Acme Hosting"), vend("b", "Zeta Print")], [bill("a", "Acme Hosting", pd({ iban: "NL91ABNA0417164300" })), bill("b", "Zeta Print", pd({ iban: "NL91 ABNA 0417 1643 00" }))]);
    const [x] = linkSuggestions(s);
    expect(x.strength).toBe("check");
    expect(x.reasons[0]).toMatch(/check with the vendor/);
  });
  it("uses a shared company mail domain but never a public mailbox", () => {
    const co = state([vend("a", "Acme Hosting"), vend("b", "Zeta Print")], [bill("a", "Acme Hosting", pd({ remitEmail: "ar@acme-group.com" })), bill("b", "Zeta Print", pd({ remitEmail: "billing@acme-group.com" }))]);
    expect(linkSuggestions(co)[0].reasons[0]).toMatch(/acme-group\.com/);
    const pub = state([vend("a", "Acme Hosting"), vend("b", "Zeta Print")], [bill("a", "Acme Hosting", pd({ remitEmail: "acme@gmail.com" })), bill("b", "Zeta Print", pd({ remitEmail: "zeta@gmail.com" }))]);
    expect(linkSuggestions(pub)).toEqual([]);
  });
  it("merges name and identity evidence into one suggestion, and ignores voided bills", () => {
    const s = state([vend("a", "Northwind Hosting"), vend("b", "Northwnd Hosting")], [bill("a", "Northwind Hosting", pd({ taxId: "DE123456789" })), bill("b", "Northwnd Hosting", pd({ taxId: "DE123456789" }))]);
    const out = linkSuggestions(s);
    expect(out).toHaveLength(1);
    expect(out[0].reasons.length).toBe(2);
    const v = state([vend("a", "Acme"), vend("b", "Zeta")], [bill("a", "Acme", pd({ taxId: "DE123456789" })), bill("b", "Zeta", { ...pd({ taxId: "DE123456789" }), voided: { on: "2026-11-02" } })]);
    expect(linkSuggestions(v)).toEqual([]);
  });
  it("includes a vendor's confirmed payee details and ignores short or empty identifiers", () => {
    const s = state([vend("a", "Acme"), vend("b", "Zeta")], [bill("a", "Acme", pd({ taxId: "12" })), bill("b", "Zeta", pd({ taxId: "12" }))], { ap: { payeeBaselines: { a: { iban: "NL91ABNA0417164300", confirmedOn: "2026-01-01" } } } });
    expect(linkSuggestions(s)).toEqual([]);
    expect([...vendorIdentity("a", s.invoices, s.ap?.payeeBaselines?.a).ibans]).toEqual(["NL91ABNA0417164300"]);
  });
  it("suggests nothing for unrelated vendors", () => {
    expect(linkSuggestions(state([vend("a", "Acme"), vend("b", "Zeta")], []))).toEqual([]);
  });
});

describe("coderabbit review fixes", () => {
  it("refuses a merge that would lose names, and moves retainers across", async () => {
    const { mergeBlocked, mergeVendorRecords, MAX_ALIASES } = await import("./vendor-links");
    const v = (id: string, name: string, aliases?: string[]) => ({ id, name, aliases, category: "Other", billing: "fixed", monitoring: { enabled: true, notify: true } }) as never;
    const full = Array.from({ length: MAX_ALIASES }, (_, i) => `Name ${i}`);
    expect(mergeBlocked({ vendors: [v("a", "Acme", full), v("b", "Beta")] }, "a", "b")).toMatch(/other names/);
    const s = { vendors: [v("a", "Acme"), v("b", "Beta")], invoices: [], recovery: [], contractRates: [], credits: [], decisions: {}, retainers: [{ id: "r", vendorId: "b" }], settings: { exceptions: [] } } as never;
    expect((mergeVendorRecords(s, "a", "b") as { retainers: { vendorId: string }[] }).retainers[0].vendorId).toBe("a");
  });
});
