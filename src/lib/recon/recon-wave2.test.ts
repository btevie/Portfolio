import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Invoice, InvoiceLineItem } from "../types";
import { groupFindings, groupId, proposeGroups, subsetSums, type StatementLink } from "./grouping";
import { runRecon } from "./index";
import { lineHeaderOffset } from "./line-header";
import { activeRate, rateScheduleDrift, scheduleIssues, type RateRule } from "./rate-schedule";
import { reconcileStatement } from "./reconcile";
import { buildReconSample, SAMPLE_BILL_PREFIX, SAMPLE_ROW_PREFIX } from "./sample";

const line = (id: string, description: string, quantity: string, unitPrice: string, total?: string, kind: "item" | "fee" = "item"): InvoiceLineItem => ({ id, description, quantity, unitPrice, total: total ?? (Number(quantity) * Number(unitPrice)).toFixed(2), kind });
let n = 0;
const bill = (id: string, date: string, lines: InvoiceLineItem[], o: Partial<Invoice> = {}): Invoice => ({ vendorId: "v1", vendorName: "Northwind", number: `INV-${id}`, date, dueDate: "2027-01-31", currency: "EUR", lineItems: lines, subtotal: "0", discounts: "0", fees: "0", taxAmount: "0", total: lines.reduce((a, l) => a + Number(l.total), 0).toFixed(2), paymentStatus: "unpaid", source: "upload", createdAt: ++n, id, ...o }) as Invoice;
const sample = buildReconSample();
const input = () => ({ state: { invoices: sample.invoices, recovery: [] }, quotes: [], statements: sample.statements, holds: [], rates: sample.rates, today: "2026-12-15" });

describe("line-vs-header offset", () => {
  const usual = (i: number) => bill(`h${i}`, `2026-0${i}-03`, [line("a", "Boxes", "100", "2.40"), line("b", "Wrap", "10", "6.00")]);
  const base = [1, 2, 3].map(usual);
  it("flags overcharged lines hidden behind a credit that keeps the header normal, in exact cents", () => {
    const oct = bill("h9", "2026-04-03", [line("a", "Boxes", "100", "2.60"), line("b", "Wrap", "10", "6.00"), line("c", "Fuel surcharge", "1", "15.00", undefined, "fee"), line("d", "Loyalty credit", "1", "-35.00")]);
    expect(oct.total).toBe("300.00");
    const f = lineHeaderOffset([...base, oct]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "line_header_offset", invoiceId: "h9", severity: "high", amount: "35.00" });
    expect(f[0].title).toMatch(/credit hides/i);
    expect(f[0].evidence.join("|")).toMatch(/Fuel surcharge/);
  });
  it("flags a quantity x price that does not give the line total while the header stays within the band", () => {
    const b = bill("h8", "2026-04-03", [line("a", "Boxes", "100", "2.40"), line("b", "Wrap", "10", "6.00", "66.00")]);
    const f = lineHeaderOffset([...base, b]);
    expect(f.map((x) => x.amount)).toEqual(["6.00"]);
    expect(f[0].title).toMatch(/header looks normal/i);
  });
  it("stays quiet on a clean history, a header already well above usual, a power-of-ten slip, and with fewer than two earlier bills", () => {
    expect(lineHeaderOffset([...base, usual(4)])).toEqual([]);
    const high = bill("h7", "2026-04-03", [line("a", "Boxes", "100", "3.40"), line("b", "Wrap", "10", "6.00")]);
    expect(lineHeaderOffset([...base, high])).toEqual([]);                       // the header is already off: the main audit's job
    const slip = bill("h6", "2026-04-03", [line("a", "Boxes", "100", "2.40", "24.00"), line("b", "Wrap", "10", "6.00")]);
    expect(lineHeaderOffset([...base, slip])).toEqual([]);                       // unit-scale owns decimal slips
    expect(lineHeaderOffset([base[0], bill("h5", "2026-02-03", [line("a", "Boxes", "100", "2.40", "252.00"), line("b", "Wrap", "10", "6.00")])])).toEqual([]);
  });
  it("ignores a fee that already appeared on earlier bills", () => {
    const withFee = (i: number) => bill(`f${i}`, `2026-0${i}-03`, [line("a", "Boxes", "100", "2.40"), line("b", "Admin fee", "1", "5.00", undefined, "fee")]);
    expect(lineHeaderOffset([1, 2, 3, 4].map(withFee))).toEqual([]);
  });
});

describe("multi-row statements and batch grouping", () => {
  const alder = sample.statements.find((s) => s.id.endsWith("st-alder"))!, bills = sample.invoices;
  it("finds the sum subset in a stable order with a bounded search", () => {
    const items = [{ id: "b", c: 21550 }, { id: "a", c: 48000 }, { id: "c", c: 9999 }, { id: "d", c: 60000 }];
    expect(subsetSums(items, 79549)).toEqual([["a", "b", "c"]]);
    expect(subsetSums([...items].reverse(), 79549)).toEqual([["a", "b", "c"]]);
    expect(subsetSums(items, 1)).toEqual([]);
    expect(subsetSums([{ id: "x", c: 100 }], 100)).toEqual([]);                  // a group needs at least two
  });
  it("proposes a reference batch, an amount batch and a set of part payments, and nothing is applied until confirmed", () => {
    const p = proposeGroups(alder, bills);
    const by = (b: string) => p.find((x) => x.basis === b)!;
    expect(by("amount")).toMatchObject({ lineIds: ["a-l1"], invoiceIds: [`${SAMPLE_BILL_PREFIX}ac-1`, `${SAMPLE_BILL_PREFIX}ac-2`, `${SAMPLE_BILL_PREFIX}ac-3`], rowCents: 79549, invoiceCents: 79549, ambiguous: false });
    expect(by("rows")).toMatchObject({ lineIds: ["a-l2", "a-l3"], invoiceIds: [`${SAMPLE_BILL_PREFIX}ac-4`], rowCents: 60000, invoiceCents: 60000 });
    expect(by("reference")).toMatchObject({ lineIds: ["a-l4"], invoiceIds: [`${SAMPLE_BILL_PREFIX}ac-5`, `${SAMPLE_BILL_PREFIX}ac-6`], rowCents: 20500, invoiceCents: 20000 });
    expect(p).toHaveLength(3);
    // Unconfirmed: the batch row is still reported as a charge with no bill.
    expect(reconcileStatement(alder, bills).some((f) => f.kind === "orphan_charge")).toBe(true);
  });
  it("applies a confirmed group: matching groups go quiet, a gap becomes one exact finding, and ungrouped rows keep their old checks", () => {
    const p = proposeGroups(alder, bills), link = (x: (typeof p)[number]): StatementLink => ({ id: x.id, statementId: x.statementId, lineIds: x.lineIds, invoiceIds: x.invoiceIds, manual: false });
    const f = reconcileStatement(alder, bills, p.map(link));
    expect(f.filter((x) => x.kind === "orphan_charge")).toEqual([]);
    expect(f.map((x) => [x.kind, x.amount, x.invoiceId])).toEqual([["batch_mismatch", "5.00", `${SAMPLE_BILL_PREFIX}ac-5`]]);
    expect(f[0].detail).toMatch(/205\.00/);
    // Confirmed groups leave no proposals behind.
    expect(proposeGroups(alder, bills, p.map(link))).toEqual([]);
  });
  it("lets you override by hand, including a gap in either direction, and refuses a currency mix", () => {
    const manual: StatementLink = { id: "m1", statementId: alder.id, lineIds: ["a-l2"], invoiceIds: [`${SAMPLE_BILL_PREFIX}ac-2`, `${SAMPLE_BILL_PREFIX}ac-6`], manual: true };   // 300.00 against 215.50 + 80.00
    const f = groupFindings(alder, [manual], bills);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "batch_mismatch", amount: "4.50", severity: "medium" });
    expect(f[0].evidence.join("|")).toMatch(/Grouped by you/);
    const under: StatementLink = { id: "m2", statementId: alder.id, lineIds: ["a-l1"], invoiceIds: [`${SAMPLE_BILL_PREFIX}ac-1`, `${SAMPLE_BILL_PREFIX}ac-4`], manual: true };   // 795.49 against 1,080.00
    expect(groupFindings(alder, [under], bills)[0]).toMatchObject({ amount: "0.00", severity: "low" });
    const usd = bills.map((b) => (b.id.endsWith("ac-2") ? { ...b, currency: "USD" } : b));
    expect(groupFindings(alder, [manual], usd)).toEqual([]);
  });
  it("hides a rejected suggestion, and reports ambiguity instead of guessing", () => {
    const p = proposeGroups(alder, bills), id = p[0].id;
    expect(proposeGroups(alder, bills, [], [id]).some((x) => x.id === id)).toBe(false);
    const twin = [bill("t1", "2026-10-01", [line("a", "A", "1", "10.00")], { number: "T-1" }), bill("t2", "2026-10-02", [line("a", "A", "1", "20.00")], { number: "T-2" }), bill("t3", "2026-10-03", [line("a", "A", "1", "10.00")], { number: "T-3" }), bill("t4", "2026-10-04", [line("a", "A", "1", "20.00")], { number: "T-4" })];
    const st = { id: "s", vendorId: "v1", label: "S", currency: "EUR", lines: [{ id: "l1", date: "2026-10-20", ref: "", description: "Batch", amount: "30.00", kind: "charge" as const }] };
    const amb = proposeGroups(st, twin);
    expect(amb.length).toBeGreaterThan(1);
    expect(amb.every((x) => x.ambiguous)).toBe(true);
    expect(amb.map((x) => x.id)).toEqual([...new Set(amb.map((x) => x.id))]);
    expect(groupId("s", ["l2", "l1"], ["b", "a"])).toBe(groupId("s", ["l1", "l2"], ["a", "b"]));
  });
  it("does not change how an ordinary statement reconciles", () => {
    const b = bill("1", "2026-10-05", [line("a", "Hosting", "1", "120.00")], { number: "INV-1001" });
    const st = { id: "s1", vendorId: "v1", label: "Oct", currency: "EUR", lines: [{ id: "l1", date: "2026-10-05", ref: "INV-1001", description: "Hosting", amount: "125.00", kind: "charge" as const }] };
    expect(reconcileStatement(st, [b]).map((f) => f.kind)).toEqual(["statement_amount"]);
    expect(reconcileStatement(st, [b], [])).toEqual(reconcileStatement(st, [b]));
    expect(proposeGroups(st, [b])).toEqual([]);
  });
});

describe("effective-date rate schedules", () => {
  const rule = (id: string, price: string, from?: string, to?: string): RateRule => ({ id, vendorId: "v1", label: "", match: "consulting", unitPrice: price, currency: "EUR", ...(from ? { effectiveFrom: from } : {}), ...(to ? { effectiveTo: to } : {}) });
  const rules = [rule("r1", "135.00", "2026-01-01", "2026-06-30"), rule("r2", "120.00", "2026-07-01")];
  const hours = (date: string, unit: string, qty = "8") => bill(`c${date}`, date, [line("a", "Senior consulting (hours)", qty, unit)]);
  it("picks the rate in force on the bill's date, ends included", () => {
    const at = (d: string) => activeRate(rules, "v1", "EUR", "Senior consulting", d)?.id;
    expect([at("2025-12-31"), at("2026-01-01"), at("2026-06-30"), at("2026-07-01"), at("2027-05-01")]).toEqual([undefined, "r1", "r1", "r2", "r2"]);
    expect(activeRate(rules, "v2", "EUR", "Senior consulting", "2026-02-01")).toBeUndefined();
    expect(activeRate(rules, "v1", "USD", "Senior consulting", "2026-02-01")).toBeUndefined();
  });
  it("judges each bill against its own date's rate", () => {
    expect(rateScheduleDrift(hours("2026-06-30", "135.00"), rules)).toEqual([]);             // right then
    const old = rateScheduleDrift(hours("2026-07-28", "135.00"), rules);
    expect(old).toHaveLength(1);
    expect(old[0]).toMatchObject({ kind: "rate_schedule_drift", amount: "120.00", severity: "high" });  // 15.00 x 8
    expect(old[0].title).toMatch(/Old rate still billed after 2026-06-30/);
    const early = rateScheduleDrift(hours("2026-06-15", "120.00"), [rule("r1", "100.00", "2026-01-01", "2026-06-30"), rule("r2", "120.00", "2026-07-01")]);
    expect(early[0].title).toMatch(/New rate billed before it starts on 2026-07-01/);
    expect(early[0].amount).toBe("160.00");
  });
  it("never flags a lower price, a missing rule, a credit note, or a gap, and prices several lines together", () => {
    expect(rateScheduleDrift(hours("2026-08-01", "100.00"), rules)).toEqual([]);
    expect(rateScheduleDrift(hours("2025-06-01", "999.00"), rules)).toEqual([]);
    expect(rateScheduleDrift({ ...hours("2026-08-01", "150.00"), isCredit: true }, rules)).toEqual([]);
    const two = bill("two", "2026-08-01", [line("a", "Senior consulting A", "4", "125.00"), line("b", "Senior consulting B", "4", "125.00")]);
    expect(rateScheduleDrift(two, rules).map((f) => f.amount)).toEqual(["40.00"]);
  });
  it("reports overlaps and gaps in a schedule", () => {
    expect(scheduleIssues(rules)).toEqual([]);
    expect(scheduleIssues([...rules, rule("r3", "110.00", "2026-06-01", "2026-06-20")]).map((i) => i.kind)).toEqual(["overlap"]);
    const gap = scheduleIssues([rule("a", "1.00", undefined, "2026-03-31"), rule("b", "2.00", "2026-05-01")]);
    expect(gap).toHaveLength(1); expect(gap[0]).toMatchObject({ kind: "gap" }); expect(gap[0].text).toMatch(/2026-04-01 and 2026-04-30/);
  });
});

describe("sample fixture", () => {
  it("is fictional, labelled, prefixed and deterministic", () => {
    const a = buildReconSample(), b = buildReconSample();
    expect(a.invoices.map((i) => [i.id, i.total])).toEqual(b.invoices.map((i) => [i.id, i.total]));
    expect(a.invoices.every((i) => i.source === "demo" && i.id.startsWith(SAMPLE_BILL_PREFIX) && i.vendorId.startsWith(`v-${SAMPLE_BILL_PREFIX}`))).toBe(true);
    expect(a.statements.every((s) => s.id.startsWith(SAMPLE_ROW_PREFIX)) && a.rates.every((r) => r.id.startsWith(SAMPLE_ROW_PREFIX))).toBe(true);
    expect(a.invoices.some((i) => i.isCredit)).toBe(true);
    expect(new Set(a.invoices.map((i) => i.id)).size).toBe(a.invoices.length);
    for (const i of a.invoices) expect(i.total).toMatch(/^\d+\.\d{2}$/);
  });
  it("shows each new check at once, with exact amounts", () => {
    const r = runRecon(input()), at = (k: string) => r.findings.filter((f) => f.kind === k);
    expect(at("line_header_offset").map((f) => [f.invoiceId, f.amount])).toEqual([[`${SAMPLE_BILL_PREFIX}kp-5`, "35.00"], [`${SAMPLE_BILL_PREFIX}kp-6`, "6.00"]]);
    expect(at("rate_schedule_drift").map((f) => [f.invoiceId, f.amount])).toEqual([[`${SAMPLE_BILL_PREFIX}tc-3`, "120.00"]]);
    expect(r.proposals.map((p) => p.basis).sort()).toEqual(["amount", "reference", "rows"]);
    expect(at("orphan_charge").some((f) => f.amount === "49.00")).toBe(true);
    expect(at("credit_mismatch").some((f) => f.amount === "5.00")).toBe(true);
  });
  it("is stable: the same input gives the same findings, with no duplicate ids", () => {
    const a = runRecon(input()), b = runRecon(input());
    expect(a).toEqual(b);
    expect(new Set(a.findings.map((f) => f.id)).size).toBe(a.findings.length);
  });
  it("reports nothing once the sample bills are gone, even if its statements and rates linger", () => {
    const r = runRecon({ ...input(), state: { invoices: [], recovery: [] } });
    expect(r.findings).toEqual([]); expect(r.proposals).toEqual([]);
  });
  it("leaves your own statements and rates alone when the sample's own are used or removed", () => {
    const mine = bill("m1", "2026-10-01", [line("a", "Hosting", "1", "100.00")]);
    const own = { id: "u1", vendorId: "v1", label: "Mine", currency: "EUR", lines: [{ id: "l1", date: "2026-10-01", ref: "ZZ-9", description: "Mystery", amount: "9.00", kind: "charge" as const }] };
    const r = runRecon({ ...input(), state: { invoices: [mine], recovery: [] }, statements: [...sample.statements, own] });
    expect(r.findings.map((f) => f.kind)).toEqual(["orphan_charge"]);
  });
});

describe("recon store", () => {
  let mod: typeof import("./store");
  beforeAll(async () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("window", { localStorage: storage });
    mod = await import("./store");
  });
  it("reads a save from before groups and rates existed", () => {
    const old = mod.cleanRecon({ quotes: [], statements: [], holds: [], dismissed: ["x"] });
    expect(old).toEqual({ quotes: [], statements: [], holds: [], dismissed: ["x"], links: [], rejected: [], rates: [] });
    expect(mod.cleanRecon(null)).toEqual(mod.EMPTY_RECON);
  });
  it("keeps valid rates and groups and drops bad ones", () => {
    const st = { id: "s1", vendorId: "v1", currency: "EUR", label: "S", lines: [{ id: "l1", date: "2026-10-01", amount: "5.00", kind: "charge" }, { id: "l2", date: "2026-10-02", amount: "6.00", kind: "charge" }] };
    const c = mod.cleanRecon({ statements: [st], rates: [
      { id: "ok", vendorId: "v1", match: "x", unitPrice: "1.50", currency: "eur", effectiveFrom: "2026-01-01", effectiveTo: "2026-02-01" },
      { id: "backwards", vendorId: "v1", match: "x", unitPrice: "1.50", currency: "EUR", effectiveFrom: "2026-03-01", effectiveTo: "2026-02-01" },
      { id: "free", vendorId: "v1", match: "x", unitPrice: "0", currency: "EUR" }, { id: "baddate", vendorId: "v1", match: "x", unitPrice: "2", currency: "EUR", effectiveFrom: "2026-13-45" }],
    links: [{ id: "g1", statementId: "s1", lineIds: ["l1"], invoiceIds: ["a", "b"], manual: true }, { id: "g2", statementId: "s1", lineIds: ["l1"], invoiceIds: ["a"] }, { id: "g3", statementId: "s1", lineIds: ["nope"], invoiceIds: ["a"] }, { id: "g4", statementId: "zz", lineIds: ["l1"], invoiceIds: ["a"] }] });
    expect(c.rates.map((r) => [r.id, r.currency, r.effectiveFrom, r.effectiveTo])).toEqual([["ok", "EUR", "2026-01-01", "2026-02-01"], ["baddate", "EUR", undefined, undefined]]);
    expect(c.links.map((l) => l.id)).toEqual(["g1"]);                              // a row belongs to one group; unknown rows and statements are dropped
  });
  it("adds and removes the sample without touching your own rows", () => {
    const s = buildReconSample();
    mod.reconActions.addRate({ vendorId: "v1", label: "Mine", match: "x", unitPrice: "2.00", currency: "EUR" });
    mod.reconActions.addQuote({ vendorId: "v1", label: "Q", match: "hosting", unitPrice: "1.00", currency: "EUR" });
    mod.reconActions.dismiss("recon:orphan_charge:u1:l1");
    mod.reconActions.addSample({ statements: s.statements, rates: s.rates });
    mod.reconActions.addSample({ statements: s.statements, rates: s.rates });          // twice: still one copy
    mod.reconActions.dismiss(`recon:rate_schedule_drift:${SAMPLE_BILL_PREFIX}tc-3:${SAMPLE_ROW_PREFIX}rate-1`);
    mod.reconActions.rejectGroup(groupId(s.statements[1].id, ["a-l1"], ["x"]));
    let cur = mod.loadStatements();
    expect(cur.filter((x) => x.id.startsWith(SAMPLE_ROW_PREFIX))).toHaveLength(2);
    mod.reconActions.addLink({ statementId: s.statements[1].id, lineIds: ["a-l2", "a-l3"], invoiceIds: [`${SAMPLE_BILL_PREFIX}ac-4`], manual: false });
    mod.reconActions.removeSample();
    const after = mod.cleanRecon(JSON.parse(localStorage.getItem("overbill:recon:v1")!));
    cur = after.statements;
    expect(cur).toEqual([]); expect(after.links).toEqual([]); expect(after.rejected).toEqual([]);
    expect(after.rates.map((r) => r.label)).toEqual(["Mine"]); expect(after.quotes).toHaveLength(1); expect(after.dismissed).toEqual(["recon:orphan_charge:u1:l1"]);
    expect(mod.hasSampleRecon(after)).toBe(false);
  });
});

describe("coderabbit review fixes", () => {
  it("lets two statements each group their own row l1", async () => {
    const line = (d: string) => ({ id: "l1", date: d, ref: "", description: "x", amount: "10.00", kind: "charge" });
    const raw = { statements: [{ id: "s1", vendorId: "v1", label: "A", currency: "EUR", lines: [line("2026-10-01")] }, { id: "s2", vendorId: "v1", label: "B", currency: "EUR", lines: [line("2026-11-01")] }],
      links: [{ id: "k1", statementId: "s1", lineIds: ["l1"], invoiceIds: ["a"] }, { id: "k2", statementId: "s2", lineIds: ["l1"], invoiceIds: ["b"] }] };
    const mod = await import("./store");
    expect(mod.cleanRecon(raw).links.map((l) => l.id)).toEqual(["k1", "k2"]);
  });
});
