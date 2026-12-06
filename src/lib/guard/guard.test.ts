import { describe, expect, it } from "vitest";
import { createSeedState } from "../data/seed";
import { parseStoredState } from "../data/validate-state";
import type { AppState, Deal, Invoice, InvoiceLineItem } from "../types";
import { dealStatus, dealStatuses, openDealAlerts, validateDeal } from "./deals";
import { detectRail, detectRailForInvoice, postCancelCharges, railGuide, revocationNotice, schemeFor } from "./rails";
import { readWorkspace, sovereigntyLedgers, workspaceFile } from "./sovereignty";
import { evaluateTier, planRank } from "./tier";

const line = (id: string, description: string, total: string): InvoiceLineItem => ({ id, description, quantity: "1", unitPrice: total, total, kind: "item" });
const bill = (id: string, date: string, total: string, extra: Partial<Invoice> = {}): Invoice => ({
  id, vendorId: "v", vendorName: "Netco", number: `N-${id}`, date, dueDate: date, currency: "EUR", lineItems: [line(`${id}-1`, "Fibre internet plan", total)],
  subtotal: total, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total, paymentStatus: "unpaid", source: "upload", createdAt: Date.parse(date), ...extra,
});
const deal = (extra: Partial<Deal> = {}): Deal => ({ id: "d1", vendorId: "v", vendorName: "Netco", currency: "EUR", kind: "discount", promisedOn: "2026-11-10", amount: "10.00", referenceTotal: "50.00", ...extra });
const ASOF = "2026-12-06";

describe("same-tier guarantee", () => {
  it("a promo that ends is not counted as a permanent saving", () => {
    const r = evaluateTier({ currency: "EUR", baseMonthly: "60.00", newMonthly: "40.00", promoMonths: 6 });
    expect(r).toMatchObject({ headlineAnnual: "240.00", netAnnual: "60.00", firstYear: "120.00", steadyAnnual: "0.00", countableAnnual: "60.00", inflatedBy: "180.00", sameTier: true, verdict: "caution" });
    expect(r.flags.map((f) => f.kind)).toEqual(["promo"]);
  });
  it("uses the real price after the promo when it is known, and can go negative", () => {
    const r = evaluateTier({ currency: "EUR", baseMonthly: "60.00", newMonthly: "40.00", standardMonthly: "70.00", promoMonths: 12 });
    expect(r).toMatchObject({ netAnnual: "60.00", firstYear: "240.00", steadyAnnual: "-120.00" });
  });
  it("prices a lost speed at the old rate per unit: half the speed for 30 is not a saving against 50", () => {
    const r = evaluateTier({ currency: "EUR", baseMonthly: "50.00", newMonthly: "30.00", baseline: { speedMbps: "100" }, offer: { speedMbps: "50" } });
    expect(r).toMatchObject({ headlineAnnual: "240.00", netAnnual: "240.00", likeForLikeAnnual: "-120.00", countableAnnual: "0.00", sameTier: false, verdict: "downgrade" });
    expect(r.flags[0].text).toContain("50%");
  });
  it("counts only the like-for-like part of a partial downgrade", () => {
    const r = evaluateTier({ currency: "EUR", baseMonthly: "50.00", newMonthly: "30.00", baseline: { speedMbps: "100" }, offer: { speedMbps: "80" } });
    expect(r).toMatchObject({ likeForLikeAnnual: "150.00", countableAnnual: "150.00", inflatedBy: "90.00", sameTier: false });
  });
  it("flags unlimited turning into a cap and a plan moving down, and counts nothing", () => {
    expect(evaluateTier({ currency: "EUR", baseMonthly: "40", newMonthly: "30", baseline: { unlimited: true }, offer: { allowance: "20" } })).toMatchObject({ countableAnnual: "0.00", verdict: "downgrade" });
    const r = evaluateTier({ currency: "EUR", baseMonthly: "40", newMonthly: "30", baseline: { plan: "Premium" }, offer: { plan: "Basic" } });
    expect(r).toMatchObject({ countableAnnual: "0.00", sameTier: false });
    expect(planRank("Premium")).toBeGreaterThan(planRank("Basic")!);
  });
  it("a clean like-for-like cut counts in full", () => {
    const r = evaluateTier({ currency: "EUR", baseMonthly: "50.00", newMonthly: "45.50", baseline: { speedMbps: "100", plan: "Fibre 100" }, offer: { speedMbps: "100", plan: "Fibre 100" } });
    expect(r).toMatchObject({ verdict: "clean", sameTier: true, countableAnnual: "54.00", headlineAnnual: "54.00", inflatedBy: "0.00" });
  });
  it("flags a rename and a price that went up", () => {
    const r = evaluateTier({ currency: "EUR", baseMonthly: "40", newMonthly: "45", baseline: { plan: "Fibre 100" }, offer: { plan: "Fibre Home" } });
    expect(r.flags.map((f) => f.kind).sort()).toEqual(["plan_name", "price_up"]);
  });
});

describe("billing-channel router", () => {
  it("detects the rail from what a bill says", () => {
    expect(detectRail({ text: "APPLE.COM/BILL Netco" })?.rail).toBe("apple");
    expect(detectRail({ text: "GOOGLE *Netco" })?.rail).toBe("google");
    expect(detectRail({ text: "PAYPAL *NETCO" })?.rail).toBe("paypal");
    expect(detectRail({ text: "SEPA incasso Netco" })?.rail).toBe("direct_debit");
    expect(detectRail({ payMethod: "card" })?.rail).toBe("card");
    expect(detectRail({ text: "Netco" })).toBeNull();
    expect(detectRailForInvoice(bill("a", "2026-11-01", "10", { payDetails: { method: "direct_debit" } }))?.rail).toBe("direct_debit");
  });
  it("gives each rail its own cancellation steps, revocation and dispute window", () => {
    expect(railGuide("apple", "Netco", "EUR").cancel[0]).toContain("Subscriptions");
    expect(railGuide("paypal", "Netco", "EUR").cancel[0]).toContain("Manage automatic payments");
    expect(railGuide("direct_debit", "Netco", "EUR")).toMatchObject({ windowDays: 56 });
    expect(railGuide("direct_debit", "Netco", "USD").chargeback).toContain("60 days");
    expect(railGuide("direct_debit", "Netco", "GBP").chargeback).toContain("Direct Debit Guarantee");
    expect(railGuide("card", "Netco", "EUR").windowDays).toBe(120);
    expect(schemeFor("EUR")).toBe("sepa");
  });
  it("writes a revocation notice that names the rail", () => {
    const n = revocationNotice({ rail: "direct_debit", name: "Netco", sender: "Ann", date: "2026-12-01", amount: "9.5", currency: "EUR" });
    expect(n).toContain("2026-12-01");
    expect(n).toContain("9.50 EUR");
    expect(n).toContain("SEPA mandate");
  });
  it("flags a bill dated after the cancellation, with the rail's dispute deadline", () => {
    const state = { invoices: [bill("a", "2026-10-01", "9.99"), bill("b", "2026-11-20", "9.99"), bill("c", "2026-09-01", "9.99")], guard: { rails: { "v|EUR": "card" as const } } };
    const subs = [{ key: "v|EUR", name: "Netco", vendorId: "v", currency: "EUR" }];
    const alerts = postCancelCharges(state, subs, { "v|EUR": "2026-11-01" }, ASOF);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ invoiceId: "b", amount: "9.99", rail: "card", windowDays: 120, deadline: "2027-03-20", expired: false });
    const sepa = postCancelCharges({ ...state, guard: { rails: { "v|EUR": "direct_debit" } } }, subs, { "v|EUR": "2026-08-15" }, ASOF);
    expect(sepa.find((a) => a.invoiceId === "c")).toMatchObject({ windowDays: 56, deadline: "2026-10-27", expired: true });
  });
  it("falls back to the detected rail when none is set", () => {
    const state = { invoices: [bill("b", "2026-11-20", "9.99", { lineItems: [line("l", "Netco via APPLE.COM/BILL", "9.99")] })] };
    const [a] = postCancelCharges(state, [{ key: "v|EUR", name: "Netco", vendorId: "v", currency: "EUR" }], { "v|EUR": "2026-11-01" }, ASOF);
    expect(a).toMatchObject({ rail: "apple", windowDays: 90 });
  });
  it("ignores subscriptions that were never cancelled", () => {
    expect(postCancelCharges({ invoices: [bill("a", "2026-11-20", "9.99")] }, [{ key: "v|EUR", name: "Netco", vendorId: "v", currency: "EUR" }], {}, ASOF)).toEqual([]);
  });
});

describe("promised vs actual next bill", () => {
  const ref = bill("r", "2026-11-01", "50.00");
  it("waits until a bill dated after the promise arrives, and never checks the bill the deal was struck on", () => {
    expect(dealStatus(deal(), [bill("same", "2026-11-10", "50.00")], ASOF).state).toBe("waiting");
    const s = dealStatus(deal(), [ref], ASOF);
    expect(s).toMatchObject({ state: "waiting", open: false });
    expect(s.waitingDays).toBe(26);
  });
  it("verifies a discount that landed to the cent", () => {
    const s = dealStatus(deal(), [ref, bill("n", "2026-12-01", "40.00")], ASOF);
    expect(s).toMatchObject({ state: "verified", open: false, landedTotal: "10.00" });
    expect(s.latest).toMatchObject({ expected: "10.00", landed: "10.00", shortfall: "0.00", ok: true });
  });
  it("is short when one cent is missing", () => {
    const s = dealStatus(deal(), [ref, bill("n", "2026-12-01", "40.01")], ASOF);
    expect(s).toMatchObject({ state: "short", open: true, shortfall: "0.01" });
  });
  it("is missed when the bill did not change, and re-opens", () => {
    const s = dealStatus(deal(), [ref, bill("n", "2026-12-01", "50.00")], ASOF);
    expect(s).toMatchObject({ state: "missed", open: true, shortfall: "10.00" });
    expect(openDealAlerts({ invoices: [ref, bill("n", "2026-12-01", "50.00")], guard: { deals: [deal()] } }, ASOF)).toHaveLength(1);
  });
  it("a discount that lands once and then drops is re-opened as lapsed", () => {
    const invoices = [ref, bill("n1", "2026-12-01", "40.00"), bill("n2", "2027-01-01", "50.00")];
    expect(dealStatus(deal(), invoices, "2027-01-05")).toMatchObject({ state: "lapsed", open: true, shortfall: "10.00" });
  });
  it("set aside stays quiet until a newer bill fails again", () => {
    const first = [ref, bill("n1", "2026-12-01", "50.00")];
    const acked = deal({ ack: "n1" });
    expect(dealStatus(acked, first, ASOF).open).toBe(false);
    expect(dealStatus(acked, [...first, bill("n2", "2027-01-01", "50.00")], "2027-01-05").open).toBe(true);
  });
  it("ignores other vendors, other currencies and credit notes", () => {
    const other = bill("o", "2026-12-01", "40.00", { vendorId: "w" });
    const usd = bill("u", "2026-12-01", "40.00", { currency: "USD" });
    const note = bill("c", "2026-12-01", "10.00", { isCredit: true });
    expect(dealStatus(deal(), [ref, other, usd, note], ASOF).state).toBe("waiting");
  });
  it("checks a fee waiver by its line", () => {
    const fee = deal({ kind: "fee_waiver", amount: "15.00", feeMatch: "late fee", referenceTotal: undefined });
    const gone = bill("n", "2026-12-01", "50.00");
    expect(dealStatus(fee, [gone], ASOF)).toMatchObject({ state: "verified", landedTotal: "0.00" });
    expect(dealStatus(fee, [gone], ASOF).latest?.unconfirmed).toBe(true);
    const earlier = bill("e", "2026-11-01", "65.00", { lineItems: [line("a", "Fibre", "50.00"), line("b", "Late fee September", "15.00")] });
    expect(dealStatus(fee, [earlier, gone], ASOF)).toMatchObject({ state: "verified", landedTotal: "15.00" });
    const charged = bill("m", "2026-12-01", "65.00", { lineItems: [line("a", "Fibre", "50.00"), line("b", "Late fee October", "15.00")] });
    expect(dealStatus(fee, [charged], ASOF)).toMatchObject({ state: "missed", shortfall: "15.00" });
    const partial = bill("p", "2026-12-01", "57.50", { lineItems: [line("a", "Fibre", "50.00"), line("b", "Late fee October", "15.00"), line("c", "Late fee waiver", "-7.50")] });
    expect(dealStatus(fee, [partial], ASOF)).toMatchObject({ state: "short", shortfall: "7.50" });
  });
  it("checks a credit memo against credit lines or a credit note", () => {
    const credit = deal({ kind: "credit", amount: "12.50", referenceTotal: undefined });
    expect(dealStatus(credit, [bill("n", "2026-12-01", "50.00")], ASOF).state).toBe("missed");
    const withLine = bill("m", "2026-12-01", "37.50", { lineItems: [line("a", "Fibre", "50.00"), line("b", "Goodwill credit", "-12.50")] });
    expect(dealStatus(credit, [withLine], ASOF)).toMatchObject({ state: "verified", landedTotal: "12.50" });
    const note = bill("k", "2026-11-25", "12.50", { isCredit: true });
    expect(dealStatus(credit, [note, bill("n", "2026-12-01", "50.00")], ASOF).state).toBe("verified");
  });
  it("validates what the person typed", () => {
    expect(validateDeal({ kind: "discount", amount: "0", currency: "EUR", promisedOn: "2026-11-10", referenceTotal: "50" })).toMatch(/amount/i);
    expect(validateDeal({ kind: "discount", amount: "60", currency: "EUR", promisedOn: "2026-11-10", referenceTotal: "50" })).toMatch(/smaller/);
    expect(validateDeal({ kind: "fee_waiver", amount: "5", currency: "EUR", promisedOn: "2026-11-10" })).toMatch(/fee/);
    expect(validateDeal({ kind: "credit", amount: "5", currency: "EUR", promisedOn: "nope" })).toMatch(/day/);
    expect(validateDeal({ kind: "discount", amount: "10", currency: "EUR", promisedOn: "2026-11-10", referenceTotal: "50" })).toBeNull();
  });
  it("sorts open alerts first", () => {
    const invoices = [ref, bill("n", "2026-12-01", "50.00")];
    const list = dealStatuses({ invoices, guard: { deals: [deal({ id: "ok", promisedOn: "2026-12-03", referenceTotal: "50.00" }), deal({ id: "bad" })] } }, ASOF);
    expect(list[0].deal.id).toBe("bad");
  });
});

describe("saving and loading", () => {
  const withGuard = (): AppState => {
    const s = createSeedState();
    const vendorId = s.vendors[0].id;
    return { ...s, guard: { deals: [deal({ vendorId, vendorName: s.vendors[0].name, baseline: { speedMbps: "100", plan: "Basic" }, offer: { unlimited: true }, baseMonthly: "50", newMonthly: "40", promoMonths: 6 })], rails: { "x|EUR": "paypal" } } };
  };
  it("keeps deals and rails through a save", () => {
    const back = parseStoredState(JSON.stringify(withGuard()));
    expect(back?.state.guard?.deals?.[0]).toMatchObject({ amount: "10.00", baseline: { speedMbps: "100", plan: "Basic" }, promoMonths: 6 });
    expect(back?.state.guard?.rails).toEqual({ "x|EUR": "paypal" });
    expect(back?.dropped).toBe(0);
  });
  it("drops a bad deal, an unknown rail and a deal for a vendor that is gone", () => {
    const s = withGuard();
    const bad = { ...s, guard: { deals: [{ ...s.guard!.deals![0], amount: "-5" }, { ...s.guard!.deals![0], id: "d2", vendorId: "gone" }, { ...s.guard!.deals![0], id: "d3", kind: "weird" }], rails: { a: "bitcoin", b: "apple" } } };
    const back = parseStoredState(JSON.stringify(bad));
    expect(back?.state.guard?.deals).toBeUndefined();
    expect(back?.state.guard?.rails).toEqual({ b: "apple" });
    expect(back?.dropped).toBe(4);
  });
});

describe("100% yours ledger and portability", () => {
  const rec = { id: "c1", vendorId: "v", vendorName: "Netco", title: "t", amount: "100.00", currency: "EUR", status: "recovered" as const, notes: "", createdAt: "2026-10-01", updatedAt: "2026-10-02", source: "user" as const, recoveredAmount: "40.00", appliedAmount: "10.00", confirmedAmount: "50.00" };
  it("shows what was kept and what a 35% to 60% broker would have taken, per currency", () => {
    const invoices = [bill("r", "2026-11-01", "50.00"), bill("n", "2026-12-01", "40.00")];
    const [l] = sovereigntyLedgers({ invoices, recovery: [rec], guard: { deals: [deal()] } }, ASOF);
    expect(l).toMatchObject({ currency: "EUR", kept: "60.00", feeLow: "21.00", feeHigh: "36.00", leftHigh: "39.00", leftLow: "24.00" });
    expect(l.lines.map((x) => x.amount)).toEqual(["50.00", "10.00"]);
  });
  it("does not count the same credit twice when a dispute already holds it", () => {
    const invoices = [bill("n", "2026-12-01", "37.50", { lineItems: [line("a", "Fibre", "50.00"), line("b", "Goodwill credit", "-12.50")] })];
    const credit = deal({ kind: "credit", amount: "12.50", referenceTotal: undefined });
    const [l] = sovereigntyLedgers({ invoices, recovery: [{ ...rec, updatedAt: "2026-12-02" }], guard: { deals: [credit] } }, ASOF);
    expect(l.kept).toBe("50.00");
    expect(sovereigntyLedgers({ invoices, recovery: [rec], guard: { deals: [credit] } }, ASOF)[0].kept).toBe("62.50"); // that case ended before the promise
    expect(sovereigntyLedgers({ invoices, recovery: [], guard: { deals: [credit] } }, ASOF)[0].kept).toBe("12.50");
  });
  it("does not count sample cases or money that has not come back", () => {
    expect(sovereigntyLedgers({ invoices: [], recovery: [{ ...rec, source: "demo" }, { ...rec, id: "c2", recoveredAmount: undefined, appliedAmount: undefined, status: "disputed" }] }, ASOF)).toEqual([]);
  });
  it("exports one file with the data and the subscription list, and reads it back", () => {
    const s = withState();
    const raw = workspaceFile(s, { manual: [], marks: { "v|EUR": "cancelled" } }, new Date("2026-12-06T00:00:00Z"));
    const back = readWorkspace(raw);
    expect(back?.subscriptions).toEqual({ manual: [], marks: { "v|EUR": "cancelled" } });
    expect(parseStoredState(back!.state)?.state.vendors).toHaveLength(s.vendors.length);
    expect(readWorkspace(JSON.stringify(s))).toBeNull();
    expect(readWorkspace("not json")).toBeNull();
  });
  it("round-trips money and evidence side stores while still reading older workspace files", () => {
    const s = withState(), subscriptions = { manual: [{ id: "sub-1" }] }, money = { accounts: [{ id: "acc-1", currency: "HKD" }] }, leverage = { timeline: [{ hash: "h" }] };
    const raw = workspaceFile(s, subscriptions, money, leverage);
    expect(readWorkspace(raw)).toMatchObject({ subscriptions, money, leverage });
    const v1 = JSON.stringify({ kind: "overbill-workspace", version: 1, state: s, subscriptions });
    expect(readWorkspace(v1)).toMatchObject({ subscriptions });
  });
});
function withState(): AppState { return createSeedState(); }
