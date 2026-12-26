import { describe, expect, it } from "vitest";
import { bhQ, priceDrift, rankFindings, twoSidedP, vendorVolatility } from "../calibration";
import { auditInvoice } from "../engine";
import { ctx, invoice, line, monthly, vendor } from "../eval/fixtures";
import type { AuditFinding, Invoice, RecoveryRecord } from "../../types";
import { disputeAging } from "../../dispute-aging";
import { exactTotals, footerText } from "../../dossier-footer";
import { exhibitHtml, writer } from "../../exhibit";
import { buildManifest } from "../../export-pack";
import { adversarialFindings } from "./adversarial";
import { regimeFindings } from "./regime";

const run = (fn: typeof adversarialFindings, inv: Invoice, all: Invoice[]) => fn(inv, ctx(all.includes(inv) ? all : [...all, inv], vendor));
const keys = (fs: AuditFinding[]) => fs.map((f) => f.id.split(":tactic-")[1]);
const mo = (m: number, d = 1) => `2026-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const bills = (n: number, mk: (i: number) => Partial<Invoice> & { lines?: ReturnType<typeof line>[] }) => Array.from({ length: n }, (_, i) => invoice({ id: `p${i}-${Math.random()}`, number: `P-${i}`, createdAt: i + 1, date: mo(i + 1), dueDate: mo(i + 1, 28), ...mk(i) }));

describe("adversarial billing", () => {
  it("flags a trial that turns into a full-year lump sum, with tax in the amount", () => {
    const trial = bills(2, () => ({ lines: [line("Premium (free trial)", "1", "0.00")] }));
    const now = invoice({ id: "now", number: "N-1", createdAt: 50, date: mo(2, 20), lines: [line("Premium annual plan", "1", "120.00")] });
    const f = run(adversarialFindings, now, trial).find((x) => x.id.includes("trial-annual"))!;
    expect(f).toBeDefined();
    expect(f.amountAtRisk).toBe("145.20");
  });
  it("stays quiet for a paying monthly customer who buys annual, or a trial that bills monthly", () => {
    const paying = bills(3, () => ({ lines: [line("Premium", "1", "100.00")] }));
    expect(keys(run(adversarialFindings, invoice({ id: "a", createdAt: 60, date: mo(4), lines: [line("Premium annual plan", "1", "1200.00")] }), paying))).not.toContain(expect.stringMatching(/trial-annual/));
    const trial = bills(2, () => ({ lines: [line("Premium (free trial)", "1", "0.00")] }));
    expect(run(adversarialFindings, invoice({ id: "b", createdAt: 61, date: mo(2, 20), lines: [line("Premium", "1", "10.00")] }), trial).some((f) => f.id.includes("trial-annual"))).toBe(false);
  });

  it("flags one salami-sliced day once, on the last bill, and sizes the excess to the cent", () => {
    const usual = bills(3, () => ({ lines: [line("Plan", "1", "100.00")] })); // 121.00 each with tax
    const parts = [0, 1, 2, 3].map((i) => invoice({ id: `s${i}`, number: `S-${i}`, createdAt: 100 + i, date: mo(4), lines: [line("Plan part", "1", "50.00")] })); // 60.50 each
    const all = [...usual, ...parts];
    const f = run(adversarialFindings, parts[3], all).find((x) => x.id.includes("salami"))!;
    expect(f.amountAtRisk).toBe("121.00"); // 242.00 combined - 121.00 usual
    expect(run(adversarialFindings, parts[0], all).some((x) => x.id.includes("salami"))).toBe(false);
    expect(run(adversarialFindings, parts[3], [...usual, parts[0], parts[3]]).some((x) => x.id.includes("salami"))).toBe(false); // only two bills on the day
  });

  it("flags a crossed-out price that earlier bills never charged, and an illusory discount that cancels a new fee", () => {
    const usual = bills(3, () => ({ lines: [line("Widget", "1", "100.00")] }));
    const fake = invoice({ id: "w", createdAt: 70, date: mo(4), lines: [line("Widget (was 150.00)", "1", "100.00")] });
    expect(keys(run(adversarialFindings, fake, usual))).toEqual([expect.stringMatching(/^fake-was-/)]);
    const honest = invoice({ id: "w2", createdAt: 71, date: mo(4), lines: [line("Widget (was 102.00)", "1", "100.00")] });
    expect(run(adversarialFindings, honest, usual)).toEqual([]);
    const cancel = invoice({ id: "c", createdAt: 72, date: mo(4), lines: [line("Widget", "1", "100.00"), line("Setup fee", "1", "25.00", { kind: "fee" }), line("Promo discount", "1", "-25.00")] });
    expect(keys(run(adversarialFindings, cancel, usual))).toEqual([expect.stringMatching(/^fake-credit-/)]);
    const waived = invoice({ id: "c2", createdAt: 73, date: mo(4), lines: [line("Widget", "1", "100.00"), line("Setup fee", "1", "25.00", { kind: "fee" }), line("Setup fee waived", "1", "-25.00")] });
    expect(run(adversarialFindings, waived, usual).some((f) => f.id.includes("fake-credit"))).toBe(false);
  });

  it("flags numbers that run backwards while dates move forward, and the core rule still catches a reused number", () => {
    const seq = bills(3, (i) => ({ number: `INV-${String(100 + i).padStart(4, "0")}`, lines: [line("Plan", "1", "100.00")] }));
    const back = invoice({ id: "b", number: "INV-0050", createdAt: 80, date: mo(4), lines: [line("Plan", "1", "100.00")] });
    expect(keys(run(adversarialFindings, back, seq))).toEqual(["sequence"]);
    const fwd = invoice({ id: "f", number: "INV-0103", createdAt: 81, date: mo(4), lines: [line("Plan", "1", "100.00")] });
    expect(run(adversarialFindings, fwd, seq)).toEqual([]);
    const reused = invoice({ id: "r", number: "INV-0101", createdAt: 82, date: mo(4), lines: [line("Plan", "1", "130.00")] });
    const audit = auditInvoice(reused, ctx([...seq, reused], vendor));
    expect(audit.findings.some((f) => f.ruleId === "duplicate_invoice" && f.id.includes("renumbered"))).toBe(true);
  });
});

describe("per-vendor calibration and ranking", () => {
  const series = (prices: string[], name: string) => { const all = monthly(prices, { vendorName: name }); return { all, inv: all[all.length - 1] }; };
  const stable = series(["100.00", "100.50", "100.00", "100.50", "100.00", "100.50", "115.00"], "Steady Co");
  const wild = series(["100.00", "140.00", "80.00", "150.00", "90.00", "130.00", "140.00"], "Wild Co");

  it("measures each vendor's own volatility and scales the drift test with it", () => {
    const vs = vendorVolatility(stable.inv, ctx(stable.all)), vw = vendorVolatility(wild.inv, ctx(wild.all));
    expect(vs.reliable && vw.reliable).toBe(true);
    expect(vs.sigma).toBeLessThan(0.01);
    expect(vw.sigma).toBeGreaterThan(0.2);
    const ds = priceDrift(stable.inv, ctx(stable.all))!, dw = priceDrift(wild.inv, ctx(wild.all))!;
    expect(ds.z).toBeGreaterThan(10);
    expect(Math.abs(dw.z)).toBeLessThan(1);
    expect(dw.thresholdPct).toBeGreaterThan(ds.thresholdPct);
    expect(ds.thresholdPct).toBe(10); // never below the configured review threshold
  });
  it("falls back to a wide prior when a vendor has too little history", () => {
    const few = series(["100.00", "101.00"], "Few Co");
    expect(vendorVolatility(few.inv, ctx(few.all))).toEqual({ n: 0, sigma: 0.08, reliable: false });
  });
  it("computes Benjamini-Hochberg q-values and normal tail probabilities exactly as specified", () => {
    expect(bhQ([0.001, 0.02, 0.5]).map((q) => Number(q.toFixed(6)))).toEqual([0.003, 0.03, 0.5]);
    expect(bhQ([0.5, 0.001, 0.02]).map((q) => Number(q.toFixed(6)))).toEqual([0.5, 0.003, 0.03]); // input order kept
    expect(twoSidedP(0)).toBeCloseTo(1, 6);
    expect(twoSidedP(1.96)).toBeCloseTo(0.05, 3);
  });
  const mk = (id: string, o: Partial<AuditFinding>): AuditFinding => ({ id, invoiceId: "x", ruleId: "unexpected_fee", classification: "REVIEW_NEEDED", severity: "medium", title: id, explanation: "", expected: "", actual: "", difference: "", evidence: [], confidence: "low", confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: "0.00", ...o });
  it("ranks proven errors above strong signals above weak observations", () => {
    const r = rankFindings([
      mk("x:tactic-weak1", {}), mk("x:tactic-weak2", {}), mk("x:tactic-strong", { confidence: "high" }),
      mk("x:arithmetic:sum", { ruleId: "arithmetic", classification: "LIKELY_ERROR", confidence: "high", amountAtRisk: "5.00" }),
    ], stable.inv, ctx(stable.all));
    expect(r.map((x) => x.finding.id)).toEqual(["x:arithmetic:sum", "x:tactic-strong", "x:tactic-weak1", "x:tactic-weak2"]);
    expect(r.map((x) => x.tier)).toEqual(["error", "signal", "watch", "watch"]);
  });
  it("is a signal for a steady vendor and noise for a volatile one with the same finding", () => {
    const f = mk("x:price_history:jump", { ruleId: "price_history", confidence: "high" });
    expect(rankFindings([f], stable.inv, ctx(stable.all))[0].tier).toBe("signal");
    expect(rankFindings([f], wild.inv, ctx(wild.all))[0].tier).toBe("noise");
  });
});

describe("dispute aging", () => {
  const rec = (over: Partial<RecoveryRecord> = {}): RecoveryRecord => ({
    id: "c1", vendorId: "v", vendorName: "Acme Ltd", title: "Charged twice", amount: "50.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-11-01", updatedAt: "2026-11-01",
    events: [{ id: "e1", at: "2026-11-01T09:00:00.000Z", kind: "disputed", text: "Sent", date: "2026-11-01" }], ...over,
  });
  const at = (d: string, r = rec(), o: Parameters<typeof disputeAging>[2] = {}) => disputeAging(r, d, o)!;

  it("climbs from initial outreach to formal demand to the final rung, with badges and bands", () => {
    expect([at("2026-11-04").stage, at("2026-11-04").band, at("2026-11-04").badge]).toEqual(["initial", "fresh", "Day 3 · Initial outreach"]);
    expect([at("2026-11-09").stage, at("2026-11-09").band]).toEqual(["initial", "due"]);
    expect([at("2026-11-15").stage, at("2026-11-15").band, at("2026-11-15").template.route]).toEqual(["formal_demand", "due", "formal"]);
    expect([at("2026-11-25").band, at("2026-11-25").tone]).toEqual(["overdue", "bad"]);
    expect([at("2026-11-29").stage, at("2026-11-29").template.route]).toEqual(["chargeback_ombudsman", "ombudsman"]);
    expect(at("2027-01-01").band).toBe("stale");
    expect(at("2026-11-04").nextIn).toBe(11);
    expect(at("2026-11-29").nextIn).toBeNull();
  });
  it("uses a chargeback letter when the bill was paid by card, and keeps the claim to the cent", () => {
    const inv = invoice({ id: "i", number: "N-9", payDetails: { method: "card" }, paymentStatus: "paid" });
    const a = at("2026-11-29", rec(), { invoice: inv, sender: "Sam" });
    expect(a.template.route).toBe("chargeback");
    expect(a.template.body).toMatch(/50[.,]00/);
    expect(a.template.body).toContain("Sam");
    const debit = at("2026-11-29", rec(), { invoice: invoice({ id: "d", payDetails: { method: "direct_debit" }, paidOn: "2026-11-10" }) });
    expect(debit.template.notes.join(" ")).toMatch(/56 days/);
  });
  it("handles no contact date, a vendor reply, a promised refund and a closed case", () => {
    const none = at("2026-11-10", rec({ status: "flagged", events: [] }));
    expect([none.days, none.stage, none.badge]).toEqual([null, "initial", "Not sent yet · open 9 d"]);
    const replied = at("2026-11-12", rec({ events: [...rec().events!, { id: "e2", at: "2026-11-10T09:00:00.000Z", kind: "vendor_response", text: "No", date: "2026-11-10" }] }));
    expect(replied.replied).toBe(true);
    expect(replied.badge).toContain("replied");
    expect(at("2026-11-20", rec({ status: "credit_issued" })).band).toBe("waiting");
    expect(disputeAging(rec({ status: "recovered" }), "2026-11-20")).toBeNull();
  });
});

describe("billing regime shifts", () => {
  const plan = (n: number, extra: (i: number) => ReturnType<typeof line>[] = () => []) => bills(n, (i) => ({ lines: [line("Plan", "1", "100.00"), ...extra(i)] }));
  const now = (lines: ReturnType<typeof line>[], date = mo(5), o: Partial<Invoice> = {}) => invoice({ id: `now-${Math.random()}`, number: "NOW-1", createdAt: 99, date, lines, ...o });

  it("flags a currency change once two bills in the old currency are on record", () => {
    const eur = plan(3);
    expect(keys(run(regimeFindings, now([line("Plan", "1", "100.00")], mo(4), { currency: "USD" }), eur))).toEqual(["regime-currency"]);
    expect(run(regimeFindings, now([line("Plan", "1", "100.00")], mo(4)), eur)).toEqual([]);
  });
  it("flags a steady billing day that moves by five days or more, not a one-day wobble", () => {
    const four = plan(4);
    expect(keys(run(regimeFindings, now([line("Plan", "1", "100.00")], mo(5, 9)), four))).toEqual(["regime-billing-day"]);
    expect(run(regimeFindings, now([line("Plan", "1", "100.00")], mo(5, 2)), four)).toEqual([]);
  });
  it("flags a fee that has become recurring, with the yearly cost to the cent", () => {
    const hist = plan(4, (i) => (i === 3 ? [line("Platform fee", "1", "5.00", { kind: "fee" })] : []));
    const f = run(regimeFindings, now([line("Plan", "1", "100.00"), line("Platform fee", "1", "5.00", { kind: "fee" })]), hist).find((x) => x.id.includes("regime-recurring"))!;
    expect(f.amountAtRisk).toBe("6.05");
    expect(f.evidence.join(" ")).toContain("72.60");
    expect(run(regimeFindings, now([line("Plan", "1", "100.00"), line("Platform fee", "1", "5.00", { kind: "fee" })]), plan(4, () => [line("Platform fee", "1", "5.00", { kind: "fee" })]))).toEqual([]);
  });
  it("flags a flat bill that turns metered, and a metered bill that turns flat", () => {
    expect(keys(run(regimeFindings, now([line("Usage", "137", "0.45")]), plan(4)))).toEqual(["regime-model-metered"]);
    const usage = bills(4, (i) => ({ lines: [line("Usage", String([120, 150, 90, 110][i]), "0.50")] }));
    expect(keys(run(regimeFindings, now([line("Usage", "1", "60.00")]), usage))).toEqual(["regime-model-flat"]);
    expect(run(regimeFindings, now([line("Usage", "130", "0.50")]), usage)).toEqual([]);
  });
});

describe("dossier footer and export metadata", () => {
  it("sums per currency in integer cents without float drift", () => {
    const t = exactTotals([{ label: "T", currency: "EUR", amount: "0.10" }, { label: "T", currency: "EUR", amount: "0.20" }, { label: "T", currency: "USD", amount: "1.005" }]);
    expect(t).toEqual([{ label: "T", currency: "EUR", cents: "30", amount: "0.30" }, { label: "T", currency: "USD", cents: "101", amount: "1.01" }]);
  });
  it("states local-first, 0% fee, redaction and exact totals in every exhibit footer", () => {
    for (const redact of [false, true]) {
      const html = exhibitHtml({ title: "T", subtitle: "S", sections: [{ title: "A", body: "<p>x</p>" }], note: "n", redacted: redact, now: new Date("2026-12-01T00:00:00Z"), w: writer(undefined, false), totals: [{ label: "Invoice total", currency: "EUR", amount: "1210.50" }] });
      expect(html).toContain("Local-first");
      expect(html).toContain("0% fee");
      expect(html).toContain(redact ? "Redaction applied" : "Redaction available");
      expect(html).toContain("Invoice total EUR 1210.50");
    }
    expect(footerText({ redacted: true })).not.toContain("Exact totals");
  });
  it("puts the same claims, the redaction flag and exact cents in the CSV manifest", async () => {
    const m = JSON.parse(await buildManifest("a\n", 0, new Date("2026-12-01T00:00:00Z"), { redacted: true, totals: [{ label: "Flagged", currency: "EUR", amount: "12.34" }, { label: "Flagged", currency: "EUR", amount: "0.66" }] }));
    expect(m).toMatchObject({ localFirst: true, feePercent: 0, redaction: { supported: true, applied: true }, exactTotals: [{ currency: "EUR", cents: "1300", amount: "13.00" }] });
    expect(JSON.parse(await buildManifest("a\n", 0)).redaction.applied).toBe(false);
  });
});
