import { describe, expect, it } from "vitest";
import { disputeRange } from "./audit/dispute-range";
import { auditInvoice, dedupedAmountAtRisk } from "./audit/engine";
import { identifierFindings, taxIdProblem } from "./audit/identifiers";
import { periodFindings } from "./audit/tactics/periods";
import { DEFAULT_CONFIG, type AuditContext } from "./audit/types";
import { shadowInterval } from "./engine/shadow-ledger";
import { codingChecks } from "./medical-audit/coding";
import type { Invoice, InvoiceLineItem } from "./types";

const line = (id: string, description: string, total = "31.00", quantity = "1", unitPrice = total): InvoiceLineItem => ({ id, description, quantity, unitPrice, total, kind: "item" });
const bill = (over: Partial<Invoice> = {}): Invoice => {
  const lineItems = over.lineItems ?? [line("l1", "Hosting")];
  const total = (lineItems.reduce((a, l) => a + Math.round(Number(l.total) * 100), 0) / 100).toFixed(2);
  return { id: "i1", vendorId: "v1", vendorName: "Acme", number: "A-1", date: "2026-11-01", dueDate: "2026-11-30", currency: "EUR", lineItems, subtotal: total, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total, paymentStatus: "unpaid", source: "upload", extraction: "text", createdAt: 1, ...over };
};
const ctx = (invoices: Invoice[]): AuditContext => ({ today: "2026-12-25", invoices, contractRates: [], config: DEFAULT_CONFIG });
const ids = (inv: Invoice, all: Invoice[] = [inv]) => identifierFindings(inv, ctx(all)).map((f) => f.id.split(":")[2]);

describe("tax numbers", () => {
  it("checks shape and check digits, and judges only countries it knows", () => {
    expect(taxIdProblem("DE136695976")).toBeNull();
    expect(taxIdProblem("DE136695977")).toMatch(/check digits/);
    expect(taxIdProblem("BE0776091951")).toBeNull();
    expect(taxIdProblem("NL004495445B01")).toBeNull();
    expect(taxIdProblem("NL12345")).toMatch(/shape/);
    expect(taxIdProblem("12345678")).toBeNull();
  });
  it("flags a number that changed, and one shared with another vendor, without money", () => {
    const old = bill({ id: "old", date: "2026-10-01", payDetails: { taxId: "DE136695976" } });
    const changed = bill({ payDetails: { taxId: "BE0776091951" } });
    expect(ids(changed, [old, changed])).toEqual(["drift-taxId"]);
    const other = bill({ vendorId: "v2", vendorName: "Zenith Supplies", payDetails: { taxId: "DE136695976" } });
    const found = identifierFindings(other, ctx([old, other]));
    expect(found.map((f) => f.id.split(":")[2])).toEqual(["shared-taxId"]);
    expect(found.every((f) => f.amountAtRisk === "0.00" && f.classification === "REVIEW_NEEDED")).toBe(true);
  });
  it("stays quiet when three vendors share a number (it is probably yours)", () => {
    const all = ["Acme", "Zenith", "Borealis"].map((vendorName, i) => bill({ id: `i${i}`, vendorId: `v${i}`, vendorName, createdAt: i, payDetails: { taxId: "DE136695976" } }));
    expect(ids(all[2], all)).toEqual([]);
  });
});

describe("overlapping periods and proration", () => {
  const keys = (lines: InvoiceLineItem[]) => periodFindings(bill({ lineItems: lines })).map((f) => f.id.split(":")[2]);
  it("flags two lines of one bill that cover the same days", () => {
    expect(keys([line("a", "Hosting 2026-10-01 to 2026-10-31"), line("b", "Hosting 2026-10-15 to 2026-11-14")])).toEqual(["tactic-lines-overlap-b"]);
  });
  it("leaves back-to-back periods and separate seats alone", () => {
    expect(keys([line("a", "Hosting 2026-10-01 to 2026-10-31"), line("b", "Hosting 2026-11-01 to 2026-11-30")])).toEqual([]);
    expect(keys([line("a", "Seat (Ann) 2026-10-01 to 2026-10-31"), line("b", "Seat (Bo) 2026-10-01 to 2026-10-31")])).toEqual([]);
  });
  it("flags a day count that disagrees with the printed period or the month", () => {
    expect(keys([line("a", "Pro-rata 12 of 31 days 2026-10-22 to 2026-10-31")])).toEqual(["tactic-proration-days-a"]);
    expect(keys([line("a", "Pro-rata 10 of 28 days 2026-10-22 to 2026-10-31")])).toEqual(["tactic-proration-days-a"]);
    expect(keys([line("a", "Pro-rata 10 of 31 days 2026-10-22 to 2026-10-31")])).toEqual([]);
  });
});

describe("coding checks", () => {
  const l = (id: string, code: string, modifiers: string[] = [], units = 1) => ({ id, description: code, code, modifiers, units, amountMinor: 10_000 });
  it("flags modifier conflicts and EOB gaps with no money", () => {
    const found = codingChecks({ currency: "USD", lines: [l("a", "71046", ["25"]), l("b", "64483", ["50"], 2), l("c", "99213", ["25"])] },
      { lines: [{ id: "e1", label: "x", code: "99213", billedMinor: 12_000, insurerPaidMinor: 0, patientRespMinor: 0 }] });
    expect(found.map((f) => f.id).sort()).toEqual(["eob-billed-99213", "eob-missing-64483", "eob-missing-71046", "modifier-25-a", "modifier-50-units-b"]);
    expect(found.every((f) => f.amountMinor === 0)).toBe(true);
  });
});

describe("dispute range", () => {
  it("is a point only when nothing is in doubt, and withheld when a doubt has no candidate value", () => {
    expect(shadowInterval(BigInt(5), [], (x) => x)).toEqual({ kind: "point", minor: BigInt(5) });
    expect(shadowInterval(BigInt(5), [{ reason: "date", readings: null }], (x) => x).kind).toBe("withheld");
    const many = Array.from({ length: 7 }, () => ({ reason: "r", readings: [(x: bigint) => x, (x: bigint) => x + BigInt(1)] }));
    expect(shadowInterval(BigInt(0), many, (x) => x).kind).toBe("withheld");
  });
  it("bounds two independent doubts exactly", () => {
    const step = (n: number) => ({ reason: "r", readings: [(x: bigint) => x, (x: bigint) => x + BigInt(n)] });
    expect(shadowInterval(BigInt(100), [step(20), step(-30)], (x) => x)).toMatchObject({ kind: "range", minMinor: BigInt(70), maxMinor: BigInt(120) });
  });
  it("a total that does not add up: from nothing up to the gap, with the saved bill still held", () => {
    const inv = bill({ total: "41.00" });
    const range = disputeRange(inv, ctx([inv]));
    expect(range).toMatchObject({ kind: "range", minMinor: BigInt(0), maxMinor: BigInt(1000) });
    expect(dedupedAmountAtRisk(auditInvoice(inv, ctx([inv])).findings, [inv])).toBe("0.00");
  });
  it("an unconfirmed field is withheld, and a clean bill has no range", () => {
    const unsure = bill({ unconfirmedFields: ["total"] });
    expect(disputeRange(unsure, ctx([unsure]))?.kind).toBe("withheld");
    expect(disputeRange(bill(), ctx([]))).toBeNull();
  });
  it("an unapplied credit lowers the bottom of the range", () => {
    const inv = bill({ source: "demo", lineItems: [line("a", "Support", "30.00", "2", "10.00")] });
    const open = BigInt(1000);
    expect(disputeRange(inv, ctx([inv]), BigInt(400))).toMatchObject({ kind: "range", minMinor: open - BigInt(400), maxMinor: open });
  });
});
