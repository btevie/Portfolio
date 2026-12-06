import { describe, expect, it } from "vitest";
import { auditInvoice } from "./audit/engine";
import { ctx, invoice, line } from "./audit/eval/fixtures";
import { validateFx } from "./bill-ops";
import { adversarialInvoices, rng, stateWith, stressInvoices } from "./data/stress-fixtures";
import { analyseOffer, disputeOutcome, nextEscalationDraft, refundClawbacks } from "./dispute-outcome";
import { fxView, reportingTotals } from "./fx-lock";
import { diffHeadline, importDiff } from "./import-diff";
import { LIST_SHORTCUTS, moveRow, ROW_ACTION_KEYS } from "./keys";
import { applyEvent, type EventInput } from "./recovery";
import type { FxPin, Invoice, RecoveryRecord } from "./types";

const base: RecoveryRecord = { id: "r1", vendorId: "v", vendorName: "Acme Ltd", invoiceId: "i1", title: "Overcharge", amount: "100.00", currency: "EUR", status: "flagged", notes: "", createdAt: "2026-10-01", updatedAt: "2026-10-01" };
const run = (events: EventInput[], from: RecoveryRecord = base, asOf = "2026-10-20") => events.reduce((r, e) => applyEvent(r, e, asOf), from);
const contacted = (date = "2026-10-02"): EventInput => ({ kind: "contacted", date, text: "Sent" });

describe("dispute outcome", () => {
  it("is nothing until the vendor has been contacted, and nothing once dismissed", () => {
    expect(disputeOutcome(base, "2026-10-20")).toBeNull();
    expect(disputeOutcome({ ...base, status: "dismissed" }, "2026-10-20")).toBeNull();
  });
  it("is pending while the vendor has time, and no response after the quiet period", () => {
    const r = run([contacted("2026-10-10")]);
    expect(disputeOutcome(r, "2026-10-20")).toBe("pending");
    expect(disputeOutcome(r, "2026-10-24")).toBe("rejected"); // 14 days without a word
    expect(disputeOutcome(r, "2026-10-23")).toBe("pending");
  });
  it("is rejected when the vendor refused, until a later answer arrives", () => {
    const refused = run([contacted(), { kind: "reply", date: "2026-10-05", text: "No.", rejected: true }]);
    expect(disputeOutcome(refused, "2026-10-06")).toBe("rejected");
    const again = run([{ kind: "counter", date: "2026-10-08", amount: "40.00", text: "Offer" }], refused);
    expect(disputeOutcome(again, "2026-10-09")).toBe("partial");
  });
  it("is partial for an offer below the claim, with the gap and share worked out to the cent", () => {
    const r = run([contacted(), { kind: "counter", date: "2026-10-05", amount: "60.00", text: "Offer" }]);
    expect(disputeOutcome(r, "2026-10-06")).toBe("partial");
    const a = analyseOffer(r)!;
    expect([a.gap.toFixed(2), a.coversPct, a.full]).toEqual(["40.00", "60.0", false]);
    const odd = analyseOffer({ ...r, amount: "100.01", events: [{ id: "e", at: "x", kind: "counter_offer", text: "", amount: "33.33" }] })!;
    expect([odd.gap.toFixed(2), odd.coversPct]).toEqual(["66.68", "33.3"]);
    expect(analyseOffer(base)).toBeNull();
  });
  it("is settled when the promise covers the claim, and an offer above it is full", () => {
    const r = run([contacted(), { kind: "promise", amount: "100.00" }]);
    expect(disputeOutcome(r, "2026-10-20")).toBe("settled");
    expect(analyseOffer(r)!.full).toBe(true);
  });
  it("is partial when the vendor has paid out less than claimed and nothing more is owed", () => {
    const r = run([contacted(), { kind: "promise", amount: "70.00" }, { kind: "received", date: "2026-10-08", amount: "70.00" }]);
    expect(disputeOutcome(r, "2026-10-09")).toBe("partial");
  });
  it("drafts the next message by stage and never invents figures", () => {
    const partial = run([contacted(), { kind: "counter", date: "2026-10-05", amount: "60.00", text: "Offer" }]);
    const d = nextEscalationDraft(partial, "2026-10-06", "Sam");
    expect(d.stage).toBe("counter");
    expect(d.body).toContain("60.0%");
    expect(d.body).toContain("40.00");
    expect(d.body).toContain("Sam");
    expect(nextEscalationDraft(run([contacted("2026-10-10")]), "2026-10-20").stage).toBe("chaser");
    const refused = run([contacted(), { kind: "reply", date: "2026-10-05", text: "No.", rejected: true }]);
    expect(nextEscalationDraft(refused, "2026-10-06").stage).toBe("formal");
    expect(nextEscalationDraft(run([contacted(), { kind: "promise", amount: "100.00" }]), "2026-10-20").stage).toBe("none");
  });
});

describe("refund clawback watch", () => {
  const credited = run([contacted(), { kind: "promise", amount: "50.00" }, { kind: "applied", date: "2026-10-10", amount: "50.00" }], { ...base, amount: "50.00" });
  const bill = (id: string, date: string, extra: Partial<Invoice> = {}, lines = [line("Plan", "1", "100.00")]) => invoice({ id, vendorId: "v", date, dueDate: date, createdAt: Number(id.replace(/\D/g, "")) + 10, lines, ...extra });
  const flags = (invoices: Invoice[], r = credited) => refundClawbacks({ invoices, recovery: [r] });
  it("flags reversal wording on a later bill as a high-confidence offset", () => {
    const f = flags([bill("i2", "2026-11-01", {}, [line("Plan", "1", "100.00"), line("Credit reversal", "1", "50.00", { kind: "fee" })])]);
    expect(f).toMatchObject([{ kind: "offset", confidence: "high", amount: "50.00", invoiceId: "i2" }]);
  });
  it("flags a brand-new line of exactly the credited amount as a medium-confidence offset", () => {
    const f = flags([bill("i2", "2026-11-01", { discounts: "50.00" }, [line("Plan", "1", "100.00"), line("Adjustment Q3", "1", "50.00", { kind: "fee" })])]);
    expect(f[0]).toMatchObject({ kind: "offset", confidence: "medium" });
  });
  it("flags an applied credit the next bill does not show, and clears when it does or a credit note exists", () => {
    expect(flags([bill("i2", "2026-11-01")])).toMatchObject([{ kind: "missing", amount: "50.00" }]);
    expect(flags([bill("i2", "2026-11-01", { discounts: "50.00" })])).toEqual([]);
    expect(flags([bill("i2", "2026-11-01"), invoice({ id: "cn", vendorId: "v", isCredit: true, date: "2026-10-15", lines: [line("Credit", "1", "50.00")] })])).toEqual([]);
    expect(flags([bill("i2", "2026-11-01", { discounts: "20.00" })])[0].amount).toBe("30.00"); // only the part that never showed
  });
  it("ignores bills before the credit, the disputed bill itself, other vendors and other currencies; a cash refund is not 'missing'", () => {
    expect(flags([bill("i2", "2026-09-01"), bill("i1", "2026-11-01"), bill("i3", "2026-11-01", { vendorId: "other" }), bill("i4", "2026-11-01", { currency: "USD" })])).toEqual([]);
    const cash = run([contacted(), { kind: "promise", amount: "50.00" }, { kind: "received", date: "2026-10-10", amount: "50.00" }], { ...base, amount: "50.00" });
    expect(flags([bill("i2", "2026-11-01")], cash)).toEqual([]);
  });
});

describe("multi-currency rate lock", () => {
  const pin: FxPin = { to: "EUR", rate: "0.9215", date: "2026-10-01", nowRate: "0.9480", nowDate: "2026-12-01" };
  it("keeps the bill-date value and the current value side by side, each rounded once from the exact product", () => {
    expect(fxView("1234.56", pin, "2026-10-01")).toEqual({ to: "EUR", atBill: "1137.65", now: "1170.36", change: "32.71", refStale: false });
    expect(fxView("100.00", { to: "EUR", rate: "0.9215", date: "2026-10-01" }, "2026-10-01")).toMatchObject({ atBill: "92.15", now: null, change: null });
    expect(fxView("100.00", pin, "2026-12-01").refStale).toBe(true); // reference rate two months from the bill
  });
  it("totals in the reporting currency only from bills pinned to it, and counts the rest", () => {
    const usd = (id: string, total: string, fx?: FxPin) => ({ ...invoice({ id, currency: "USD", lines: [line("Plan", "1", total)] }), total, ...(fx ? { fx } : {}) });
    const t = reportingTotals([usd("a", "100.00", pin), usd("b", "50.00", pin), usd("c", "10.00"), { ...invoice({ id: "d" }), total: "999.00" }], "EUR");
    expect(t).toEqual({ currency: "EUR", atBill: "138.23", now: "142.20", change: "3.97", bills: 2, unconverted: 1 });
    expect(reportingTotals([usd("a", "100.00", { to: "EUR", rate: "0.9", date: "2026-10-01" })], "EUR").now).toBeNull();
    expect(reportingTotals([{ ...usd("a", "100.00", pin), isCredit: true }], "EUR").bills).toBe(0);
  });
  it("validates the current rate and its date", () => {
    const inv = invoice({ currency: "USD" });
    expect(validateFx(inv, pin)).toBeNull();
    expect(validateFx(inv, { ...pin, nowRate: "0" })).toMatch(/current rate/);
    expect(validateFx(inv, { ...pin, nowDate: undefined })).toMatch(/date of the current rate/);
    expect(validateFx(inv, { ...pin, nowDate: "2026-13-01" })).toMatch(/date of the current rate/);
    expect(validateFx(inv, { to: "EUR", rate: "0.9", date: "2026-10-01" })).toBeNull();
  });
});

describe("mixed-rate and exempt lines", () => {
  const split = (o: Partial<Invoice> = {}) => {
    const lines = [line("Consulting", "1", "100.00", { taxRate: "21" }), line("Books", "1", "50.00", { taxRate: "9" }), line("Postage (exempt)", "1", "30.00", { taxRate: "0" })];
    return invoice({ lines, taxRate: undefined, taxAmount: "25.50", total: "205.50", ...o });
  };
  const taxFindings = (inv: Invoice, history: Invoice[] = []) => auditInvoice(inv, ctx([...history, inv])).findings.filter((f) => f.ruleId === "tax" || f.ruleId === "arithmetic");
  it("does not flag a correct 21% / 9% / 0% split", () => expect(taxFindings(split())).toEqual([]));
  it("does not flag exempt lines that carry no rate at all", () => {
    const lines = [line("Consulting", "1", "100.00", { taxRate: "21" }), line("Postage", "1", "30.00", { taxRate: undefined })];
    expect(taxFindings(invoice({ lines, taxRate: undefined, taxAmount: "21.00", total: "151.00" }))).toEqual([]);
  });
  it("does not report a tax-rate change when the lines legitimately carry several rates, with or without history", () => {
    const old = [1, 2, 3].map((i) => invoice({ id: `o${i}`, date: `2026-0${i}-01`, createdAt: i, taxRate: "21" }));
    expect(taxFindings(split({ taxRate: "21" }), old).filter((f) => f.id.includes("rate-drift"))).toEqual([]);
  });
  it("still catches a wrong amount on a split invoice", () => {
    const wrong = taxFindings(split({ taxAmount: "35.50", total: "215.50" }));
    expect(wrong.some((f) => f.ruleId === "tax")).toBe(true);
  });
  it("accepts a reverse-charge invoice with zero tax", () => {
    const rc = invoice({ lines: [line("Cloud (BTW verlegd)", "1", "100.00", { taxRate: "0" })], taxRate: "0", taxAmount: "0.00", total: "100.00" });
    expect(taxFindings(rc)).toEqual([]);
  });
});

describe("keyboard rows", () => {
  it("moves through rows and clamps at the ends", () => {
    expect([moveRow(-1, 5, "j"), moveRow(-1, 5, "k"), moveRow(0, 5, "k"), moveRow(4, 5, "j"), moveRow(2, 5, "ArrowDown"), moveRow(2, 5, "ArrowUp"), moveRow(2, 5, "Home"), moveRow(2, 5, "End")]).toEqual([0, 4, 0, 4, 3, 1, 0, 4]);
    expect(moveRow(0, 0, "j")).toBeNull();
    expect([moveRow(-1, 5, "ArrowDown"), moveRow(-1, 5, "ArrowUp"), moveRow(-1, 5, "Home"), moveRow(-1, 5, "End")]).toEqual([null, null, null, null]); // page scrolling is left alone
    expect(moveRow(0, 5, "x")).toBeNull();
    expect(moveRow(0, 5, "J")).toBe(1);
  });
  it("maps the quick actions and lists every one of them in the help", () => {
    expect(ROW_ACTION_KEYS).toEqual({ p: "pushback", w: "cancel" });
    const help = LIST_SHORTCUTS.map(([k]) => k.join("/")).join(" ");
    for (const k of ["J", "K", "P", "W", "F", "/"]) expect(help).toContain(k);
  });
});

describe("import diff and stress fixtures", () => {
  const hist = stressInvoices(24, { vendors: 1, lines: 2 }).map((i, n) => ({ ...i, date: `2026-${String((n % 12) + 1).padStart(2, "0")}-05`, createdAt: n + 1 }));
  it("is quiet when nothing was added", () => {
    const s = stateWith(hist.slice(0, 6));
    const d = importDiff(s, s);
    expect(d.added).toEqual([]);
    expect(diffHeadline(d)).toBeNull();
    expect(d.newSavings).toBe("0.00");
  });
  it("shows a new bill, its price hike and its payment hold, and the money newly at stake", () => {
    const before = stateWith(invoicesOf(4));
    const hike = invoice({ id: "hike", number: "H-1", date: "2026-05-01", dueDate: "2026-05-28", createdAt: 50, lines: [line("Plan", "1", "140.00")] });
    const hold = invoice({ id: "hold", number: "H-2", date: "2026-05-02", dueDate: "2026-05-28", createdAt: 51, lines: [line("Plan", "1", "100.00"), line("Pay to NL91ABNA0417164301", "1", "0.00")] });
    const d = importDiff(before, stateWith([...before.invoices, hike, hold]));
    expect(d.added.map((i) => i.id)).toEqual(["hike", "hold"]);
    expect(d.priceHikes.map((p) => p.invoice.id)).toEqual(["hike"]);
    expect(d.ibanHolds.map((p) => p.invoice.id)).toEqual(["hold"]);
    expect(Number(d.newSavings)).toBeGreaterThan(0);
    expect(diffHeadline(d)).toBe("2 new bills, 1 price hike, 1 payment hold");
  });
  it("counts credit notes apart from bills", () => {
    const before = stateWith(invoicesOf(3));
    const cn = { ...invoice({ id: "cn", number: "CN", date: "2026-04-01", createdAt: 60, lines: [line("Credit", "1", "10.00")] }), isCredit: true };
    const d = importDiff(before, stateWith([...before.invoices, cn]));
    expect([d.added.length, d.credits.length]).toEqual([0, 1]);
  });
  it("generates the same data for the same seed and different data for another", () => {
    expect(JSON.stringify(stressInvoices(50, { seed: 7 }))).toBe(JSON.stringify(stressInvoices(50, { seed: 7 })));
    expect(JSON.stringify(stressInvoices(50, { seed: 7 }))).not.toBe(JSON.stringify(stressInvoices(50, { seed: 8 })));
    expect([rng(1)(), rng(1)()]).toEqual([rng(1)(), rng(1)()]);
  });
  it("diffs a 600-bill workspace and a 40-bill batch deterministically and inside a generous budget", () => {
    const all = stressInvoices(640, { vendors: 20, lines: 5 });
    const before = stateWith(all.slice(0, 600)), after = stateWith(all);
    const t0 = performance.now();
    const a = importDiff(before, after), b = importDiff(before, after);
    expect(performance.now() - t0).toBeLessThan(90_000);
    expect(a.added).toHaveLength(40);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.priceHikes.length).toBeGreaterThan(0);
  }, 180_000);
  it("survives adversarial bills: never throws, keeps every id once, and money stays finite and to the cent", () => {
    const adv = adversarialInvoices();
    const d = importDiff(stateWith([]), stateWith(adv));
    expect(d.added.length + d.credits.length).toBe(adv.length);
    expect(d.newSavings).toMatch(/^\d+\.\d{2}$/);
    for (const i of adv) expect(() => auditInvoice(i, ctx([...adv, i]))).not.toThrow();
    expect(d.ibanHolds.map((h) => h.invoice.id)).toContain("adv-13");
    expect(JSON.stringify(importDiff(stateWith([]), stateWith(adv)))).toBe(JSON.stringify(d));
  });
});

function invoicesOf(n: number): Invoice[] {
  return Array.from({ length: n }, (_, i) => invoice({ id: `b${i}`, number: `B-${i}`, date: `2026-0${i + 1}-01`, dueDate: `2026-0${i + 1}-28`, createdAt: i + 1, lines: [line("Plan", "1", "100.00")] }));
}
