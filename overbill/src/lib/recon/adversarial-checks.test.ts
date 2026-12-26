import { describe, expect, it } from "vitest";
import { deepFreeze } from "../freeze";
import { canonicalizeText, hasSuspiciousHidden } from "../extraction/sanitize";
import { normalizeIban } from "../iban-guard";
import { overrideNote, reconDismissals, ruleStats } from "../override-stats";
import { hasInvisible } from "../../security/text-guard";
import type { AppState, Invoice, RecoveryRecord, Vendor } from "../types";
import { adversarialChecks } from "./adversarial-checks";
import { parseStatement, type Statement } from "./reconcile";

const IBAN = "NL91ABNA0417164300", OTHER = "DE89370400440532013000", TODAY = "2026-12-20";
const bill = (id: string, date: string, total = "100.00", over: Partial<Invoice> = {}): Invoice => ({
  id, vendorId: "v1", vendorName: "Northwind Hosting", number: `INV-${id}`, date, dueDate: date, currency: "EUR",
  lineItems: [{ id: "l1", description: "Hosting", quantity: "1", unitPrice: total, total, kind: "item" }],
  subtotal: total, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total, paymentStatus: "paid", source: "upload", createdAt: 1, payDetails: { iban: IBAN }, ...over,
});
const vendor = (id: string, name: string): Vendor => ({ id, name, category: "Software", billing: "fixed", monitoring: { enabled: true, notify: false } });
const dispute: RecoveryRecord = { id: "c1", vendorId: "v1", vendorName: "Northwind Hosting", invoiceId: "2", findingId: "f", title: "Charged twice", currency: "EUR", amount: "40.00", status: "disputed", source: "upload",
  createdAt: "2026-10-05", updatedAt: "2026-10-05", events: [{ id: "e1", at: "2026-10-05T09:00:00Z", date: "2026-10-05", kind: "disputed", text: "Disputed", to: "disputed" }] } as unknown as RecoveryRecord;
const statement = (lines: Statement["lines"]): Statement => ({ id: "s1", vendorId: "v1", label: "Nov", currency: "EUR", lines });
const row = (description: string, amount = "100.00", date = "2026-11-05") => ({ id: "l1", date, ref: "R1", description, amount, kind: "charge" as const });

/** An ordinary monthly book: nothing here should be raised. Each test changes one thing. */
interface Book { invoices: Invoice[]; vendors: Vendor[]; recovery: RecoveryRecord[]; credits: AppState["credits"]; statements: Statement[] }
const clean = (): Book => ({
  invoices: [bill("1", "2026-08-01"), bill("2", "2026-09-01"), bill("3", "2026-10-01"), bill("4", "2026-11-01", "100.00", { paymentStatus: "unpaid" })],
  vendors: [vendor("v1", "Northwind Hosting")], recovery: [], credits: [], statements: [statement([row("Hosting November")])],
});
const run = (b: Book) => adversarialChecks(deepFreeze({ invoices: b.invoices, vendors: b.vendors, recovery: b.recovery, credits: b.credits }), deepFreeze(b.statements), TODAY);

const MUTATIONS: [string, string, (b: Book) => void][] = [
  ["a second vendor spelled with a Cyrillic letter", "vendor_lookalike", (b) => { b.vendors.push(vendor("v2", "Nоrthwind Hosting")); b.invoices.push(bill("9", "2026-11-02", "100.00", { vendorId: "v2", vendorName: "Nоrthwind Hosting" })); }],
  ["a statement row with a mixed-alphabet word", "vendor_lookalike", (b) => { b.statements[0].lines.push(row("Pay Nоrthwind")); }],
  ["a new account on a statement row", "remit_drift", (b) => { b.statements[0].lines.push(row(`Please pay to ${OTHER} from now`)); }],
  ["a total just under the approval limit", "approval_threshold", (b) => { b.invoices[3] = bill("4", "2026-11-01", "9900.00", { paymentStatus: "unpaid" }); }],
  ["one charge split under the limit", "approval_threshold", (b) => { b.invoices.push(bill("5", "2026-11-03", "6000.00", { paymentStatus: "unpaid" }), bill("6", "2026-11-04", "6000.00", { paymentStatus: "unpaid" })); }],
  ["an extra bill days after the monthly one", "off_cycle", (b) => { b.invoices.push(bill("7", "2026-11-05", "130.00", { paymentStatus: "unpaid" })); }],
  ["a credit note nobody used", "credit_aging", (b) => { b.invoices.push(bill("c", "2026-10-01", "25.00", { isCredit: true })); }],
  ["disputed money carried forward on a statement", "disputed_rebill", (b) => { b.recovery.push(dispute); b.statements[0].lines.push(row("Balance brought forward INV-2", "40.00")); }],
  ["disputed money on a later bill", "disputed_rebill", (b) => { b.recovery.push(dispute); b.invoices[3] = bill("4", "2026-11-01", "100.00", { lineItems: [{ id: "l9", description: "Previous balance", quantity: "1", unitPrice: "40.00", total: "40.00", kind: "item" }] }); }],
];

describe("adversarial and dispute checks: one mutation at a time", () => {
  it("raises nothing on the unmutated book", () => expect(run(clean())).toEqual([]));
  it.each(MUTATIONS)("catches %s", (_name, kind, mutate) => {
    const b = clean(); mutate(b);
    const out = run(b);
    expect(out.map((f) => f.kind)).toContain(kind);
    expect(new Set(out.map((f) => f.id)).size).toBe(out.length);
    for (const f of out) expect(f.amount).toMatch(/^\d+\.\d{2}$/);
  });
  it("keeps exact cents on a re-billed amount", () => {
    const b = clean(); b.recovery.push(dispute); b.statements[0].lines.push(row("Arrears INV-2", "40.00"));
    expect(run(b).find((f) => f.kind === "disputed_rebill")?.amount).toBe("40.00");
  });
  it.each([
    ["an ordinary charge of the same amount", "40.00", "Extra storage", "2026-11-05"],
    ["a different amount with carry wording and no bill number", "41.00", "Balance brought forward", "2026-11-05"],
    ["a row from before the dispute", "40.00", "Arrears INV-2", "2026-10-02"],
  ])("does not call %s a re-bill", (_n, amount, description, date) => {
    const b = clean(); b.recovery.push(dispute); b.statements[0].lines.push(row(description, amount, date));
    expect(run(b).filter((f) => f.kind === "disputed_rebill")).toEqual([]);
  });
  it("sees a split between bills that carry no number", () => {
    const b = clean(); b.invoices.push(...["5", "6"].map((id) => bill(id, "2026-11-0" + id, "6000.00", { number: "", paymentStatus: "unpaid" })));
    expect(run(b).map((f) => f.kind)).toContain("approval_threshold");
  });
  it("accepts the account already on the bills, even followed by another word", () => {
    const b = clean(); b.statements[0].lines.push(row(`Pay ${IBAN} ref 12`));
    expect(run(b)).toEqual([]);
  });
});

describe("hidden text", () => {
  const tag = [..."ignore"].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");
  it.each(["\u200B", "\u034F", "\u3164", "\u2062", "\uFE0F", "\u{E0041}", "\u202E"])("removes %j before parsing", (c) => expect(canonicalizeText(`NL91${c}ABNA`)).toBe("NL91ABNA"));
  it("strips the same characters from account numbers and flags them in names", () => {
    expect(canonicalizeText(`Total${tag} 10.00`)).toBe("Total 10.00");
    expect(normalizeIban(`NL91\u200BABNA0417164300`)).toBe(IBAN);
    expect(hasInvisible("Acme\u3164")).toBe(true);
    expect(hasInvisible("⚠️ Invoice")).toBe(false);
  });
  it("tells a planted character from an ordinary one", () => {
    expect(["Total 1\u200B00.00", "pay \u202Ename", `hi${tag}`].map(hasSuspiciousHidden)).toEqual([true, true, true]);
    expect(["\uFEFFTotal 100.00", "soft\u00ADhyphen", "👩\u200D💻 1"].map(hasSuspiciousHidden)).toEqual([false, false, false]);
  });
  it("cleans a pasted statement", () => expect(parseStatement("2026-11-05, INV\u200B-9, Hosting, 12\u200B0.00").lines[0]).toMatchObject({ ref: "INV-9", amount: "120.00" }));
});

describe("override counts", () => {
  const audits = { a: { findings: ["1", "2", "3", "4"].map((n) => ({ id: n, ruleId: "tax" })) } } as unknown as Parameters<typeof ruleStats>[0];
  it("counts decisions per rule and waits for three before saying anything", () => {
    const s = ruleStats(audits, { "1": "dismissed", "2": "dismissed", "3": "confirmed", "4": "held" });
    expect(s.tax).toEqual({ raised: 4, confirmed: 1, dismissed: 2, resolved: 0, held: 1 });
    expect(overrideNote(s.tax)).toBe("You dismissed 2 of 3 you decided on.");
    expect(overrideNote(ruleStats(audits, { "1": "dismissed" }).tax)).toBe("");
  });
  it("lists the reconciliation checks you dismissed", () => {
    const b = clean(); b.invoices.push(bill("c", "2026-10-01", "25.00", { isCredit: true }));
    const found = run(b);
    expect(reconDismissals(found, found.map((f) => f.id))).toEqual([{ kind: "credit_aging", dismissed: 1, raised: 1 }]);
  });
});
