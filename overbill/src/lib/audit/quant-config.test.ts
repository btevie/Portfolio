import { describe, expect, it } from "vitest";
import { createSeedState } from "../data/seed";
import type { ContractRate, Invoice, InvoiceLineItem, Vendor } from "../types";
import { auditInvoice, configFromSettings } from "./engine";
import { D } from "./money";
import { allowanceMinor, checkNumber, defaultQuant, normalizeQuant, PRESET_PARAMS, resolveQuant, ruleSource, type QuantParams, type QuantSettings } from "./quant-config";
import { previewImpact } from "./quant-impact";
import type { AuditContext } from "./types";

const vendor: Vendor = { id: "v", name: "Acme Ltd", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: true } };
let n = 0;
const line = (description: string, qty: string, price: string, extra: Partial<InvoiceLineItem> = {}): InvoiceLineItem => ({ id: `l${n++}`, description, quantity: qty, unitPrice: price, total: D(qty).times(D(price)).toFixed(2), kind: "item", taxRate: "21", ...extra });
function invoice(o: Partial<Invoice> & { lines?: InvoiceLineItem[]; totalOff?: string } = {}): Invoice {
  const lines = o.lines ?? [line("Plan", "1", "100.00")];
  const sub = lines.reduce((a, l) => a.plus(D(l.total)), D(0));
  const tax = sub.times("0.21").toDecimalPlaces(2);
  const { lines: _l, totalOff, ...rest } = o; void _l;
  return { id: `i${n++}`, vendorId: vendor.id, vendorName: "Acme Ltd", number: `INV-${n}`, date: "2026-10-01", dueDate: "2026-10-31", currency: "EUR", lineItems: lines, subtotal: sub.toFixed(2), discounts: "0.00", fees: "0.00", taxAmount: tax.toFixed(2), taxRate: "21", total: sub.plus(tax).plus(totalOff ?? "0").toFixed(2), paymentStatus: "unpaid", source: "upload", createdAt: n, ...rest };
}
const quantOf = (patch: Partial<QuantParams> = {}, base: keyof typeof PRESET_PARAMS = "balanced"): QuantSettings => ({ ...defaultQuant(), params: { ...PRESET_PARAMS[base], ...patch } });
const ctx = (invoices: Invoice[], q: QuantSettings, extra: { rates?: ContractRate[] } = {}): AuditContext => ({
  today: "2026-11-26", invoices, contractRates: extra.rates ?? [], vendor, config: configFromSettings({ sensitivity: "balanced", disabledRules: [], quant: q }),
});
const run = (inv: Invoice, q: QuantSettings, all: Invoice[] = [inv], rates?: ContractRate[]) => auditInvoice(inv, ctx(all, q, { rates })).findings;
const totalFlag = (inv: Invoice, q: QuantSettings) => run(inv, q).some((f) => f.ruleId === "arithmetic" && f.id.endsWith(":total"));

describe("settings are validated strictly", () => {
  it("refuses negatives, fractions of a cent and out-of-range numbers", () => {
    expect(checkNumber("-1", "pct")).toMatch(/negative/);
    expect(checkNumber("101", "pct")).toMatch(/100 or less/);
    expect(checkNumber("0.125", "pct")).toMatch(/2 decimals/);
    expect(checkNumber("1.5", "cents")).toMatch(/whole/);
    expect(checkNumber("", "cents")).toMatch(/Enter/);
    expect(checkNumber("abc", "pct")).toMatch(/digits/);
    expect(checkNumber("2", "minHistory")).toMatch(/3 or more/);
    expect(checkNumber("3", "minHistory")).toBeNull();
    expect(checkNumber("0", "dupDays")).toMatch(/1 or more/);
    expect(checkNumber("12.5", "pct")).toBeNull();
  });
  it("clamps whatever is stored or imported into valid settings", () => {
    const q = normalizeQuant({ preset: "weird", params: { upper: { pct: -5, cap: 9e9 }, lower: { pct: 500, cap: -1 }, slack: 7, floor: -3, minHistory: 1, madK: 99, creep: 0, dupDays: 400, lookback: 5, detectors: { mad: "yes" } }, overrides: { vendors: { __proto__: { upper: { pct: 1, cap: 1 } }, a: { dupDays: -4 } } } });
    expect(q.preset).toBe("balanced");
    expect(q.params.upper).toEqual({ pct: 0, cap: 1_000_000 });
    expect(q.params.lower).toEqual({ pct: 100, cap: 0 });
    expect([q.params.slack, q.params.floor, q.params.minHistory, q.params.madK, q.params.creep, q.params.dupDays, q.params.lookback]).toEqual([0, 0, 3, 4, 1, 30, 24]);
    expect(q.params.detectors.mad).toBe(true);
    expect(q.overrides.vendors.a).toEqual({ dupDays: 1 });
    expect(Object.keys(q.overrides.vendors)).toEqual(["a"]);
  });
  it("never lets the minimum history exceed the rolling window", () => {
    expect(normalizeQuant({ params: { lookback: 6, minHistory: 20 } }).params.minHistory).toBe(6);
    expect(normalizeQuant({ params: { lookback: 0, minHistory: 20 } }).params.minHistory).toBe(20);
  });
  it("survives a backup round trip unchanged", () => {
    const q = quantOf({ upper: { pct: 0.25, cap: 7 }, madK: 2.7, benford: true });
    q.overrides.vendors.x = { creep: 5, dupDays: 9 };
    expect(normalizeQuant(JSON.parse(JSON.stringify(q)))).toEqual(q);
  });
});

describe("integer minor-unit tolerance", () => {
  const t = (pctBp: number, capMinor: number) => ({ pctBp, capMinor });
  it("takes the LOWER of the percentage or the cap", () => {
    expect(allowanceMinor("100.00", "EUR", t(100, 50), 0)).toBe(BigInt(50)); // 1% = 100 cents, cap 50 -> 50
    expect(allowanceMinor("10.00", "EUR", t(100, 50), 0)).toBe(BigInt(10)); // 1% = 10 cents, cap 50 -> 10
  });
  it("adds the rounding slack and counts the currency's own minor unit", () => {
    expect(allowanceMinor("100.00", "EUR", t(0, 0), 2)).toBe(BigInt(2));
    expect(allowanceMinor("5000", "JPY", t(100, 1000), 0)).toBe(BigInt(50)); // yen have no minor unit below 1
  });
  it("rounds down, so the same bill always gets the same answer", () => {
    expect(allowanceMinor("0.99", "EUR", t(50, 100), 0)).toBe(BigInt(0));
  });
});

describe("tolerances change severities deterministically", () => {
  const off = (cents: number) => invoice({ totalOff: (cents / 100).toFixed(2) });
  it("Strict flags a one-cent gap that Balanced forgives", () => {
    const inv = off(1);
    expect(totalFlag(inv, quantOf({}, "strict"))).toBe(true);
    expect(totalFlag(inv, quantOf({}, "balanced"))).toBe(false);
  });
  it("Balanced flags 3 cents; Relaxed (cap 5 + 1 slack) does not", () => {
    const inv = off(3);
    expect(totalFlag(inv, quantOf({}, "balanced"))).toBe(true);
    expect(totalFlag(inv, quantOf({}, "relaxed"))).toBe(false);
  });
  it("keeps the same answer however many times it runs", () => {
    const inv = off(3), q = quantOf({}, "relaxed");
    expect(JSON.stringify(run(inv, q))).toBe(JSON.stringify(run(inv, q)));
  });
  it("has separate limits for billed too much and too little", () => {
    const q = quantOf({ upper: { pct: 100, cap: 10 }, lower: { pct: 0, cap: 0 } });
    expect(totalFlag(off(8), q)).toBe(false); // over by 8 cents, within its 10 cents
    expect(totalFlag(off(-8), q)).toBe(true); // under by 8 cents, lower limit is exact
  });
  it("changes the classification when the tolerance moves", () => {
    const inv = off(5);
    const tight = auditInvoice(inv, ctx([inv], quantOf({}))).classification, loose = auditInvoice(inv, ctx([inv], quantOf({ upper: { pct: 100, cap: 100 }, lower: { pct: 100, cap: 100 } }))).classification;
    expect([tight, loose]).toEqual(["LIKELY_ERROR", "CLEAR"]);
  });
  it("applies the unit-price tolerance to an agreed contract rate", () => {
    const rate: ContractRate = { id: "r", vendorId: "v", match: "plan", unitPrice: "100.00", unit: "unit", currency: "EUR" };
    const inv = invoice({ lines: [line("Plan", "1", "100.40")] });
    const hit = (q: QuantSettings) => run(inv, q, [inv], [rate]).some((f) => f.ruleId === "contract_rate");
    expect(hit(quantOf({}))).toBe(true);
    expect(hit(quantOf({ upper: { pct: 1, cap: 100 } }))).toBe(false); // 1% of 100.00 = 100 cents, cap 100, so 40 cents is forgiven
  });
});

describe("de minimis materiality floor", () => {
  const rate: ContractRate = { id: "r", vendorId: "v", match: "plan", unitPrice: "100.00", unit: "unit", currency: "EUR" };
  const small = (d: string, i: number) => invoice({ id: `s${i}-${n}`, number: `S-${i}`, date: d, dueDate: d, lines: [line("Plan", "1", "100.30")], createdAt: i + 1 });
  const bills = [small("2026-07-01", 1), small("2026-08-01", 2), small("2026-09-01", 3)];
  const hits = (q: QuantSettings, inv: Invoice, all: Invoice[]) => run(inv, q, all, [rate]).filter((f) => f.ruleId === "contract_rate");
  it("hides a finding below the floor and shows it above", () => {
    expect(hits(quantOf({ floor: 0 }), bills[0], bills)).toHaveLength(1);
    expect(hits(quantOf({ floor: 100, repeatN: 0 }), bills[0], bills)).toHaveLength(0);
  });
  it("still shows it when it repeats on N consecutive bills from the vendor", () => {
    expect(hits(quantOf({ floor: 100, repeatN: 3 }), bills[2], bills)).toHaveLength(1);
    expect(hits(quantOf({ floor: 100, repeatN: 3 }), bills[1], bills)).toHaveLength(0); // only two bills so far
  });
});

describe("statistical controls", () => {
  const hist = (count: number, price = "100.00") => Array.from({ length: count }, (_, i) => invoice({ id: `h${i}-${n}`, number: `H-${i}`, date: `2026-0${i + 1}-01`, dueDate: `2026-0${i + 1}-28`, lines: [line("Plan", "1", i % 2 ? "101.00" : price)], createdAt: i + 1 }));
  const mad = (q: QuantSettings, count: number, spike: string) => { const h = hist(count); const inv = invoice({ date: "2026-09-01", dueDate: "2026-09-28", lines: [line("Plan", "1", spike)], createdAt: 99 }); return run(inv, q, [...h, inv]).some((f) => f.id.includes("quant-mad-outlier")); };
  it("waits for the minimum history before a statistical alert", () => {
    expect(mad(quantOf({ minHistory: 3 }), 4, "104.00")).toBe(true);
    expect(mad(quantOf({ minHistory: 6 }), 4, "104.00")).toBe(false);
  });
  it("uses the chosen robust multiplier", () => {
    expect(mad(quantOf({ madK: 2 }), 4, "103.00")).toBe(true);
    expect(mad(quantOf({ madK: 4 }), 4, "103.00")).toBe(false);
  });
  it("can switch a detector off", () => {
    const q = quantOf({}); q.params.detectors.mad = false;
    expect(mad(q, 4, "104.00")).toBe(false);
  });
  it("limits the baseline to the rolling window", () => {
    const q = (lookback: QuantParams["lookback"]) => ctx(hist(8), quantOf({ lookback }));
    const inv = invoice({ date: "2026-12-01", createdAt: 99 });
    expect(auditInvoice(inv, q(6)).comparison.sampleSize).toBe(6);
    expect(auditInvoice(inv, q(0)).comparison.sampleSize).toBe(8);
  });
});

describe("duplicate window, cadence, round numbers and Benford", () => {
  const a = invoice({ number: "A-1", date: "2026-09-01", dueDate: "2026-09-30", createdAt: 1 });
  const b = invoice({ number: "B-2", date: "2026-09-09", dueDate: "2026-10-08", createdAt: 2 });
  const dup = (q: QuantSettings, kind = "") => run(b, q, [a, b]).some((f) => f.ruleId === "duplicate_invoice" && f.id.includes(kind));
  it("uses the configured number of days and its switch", () => {
    expect(dup(quantOf({ dupDays: 5 }), ":near-")).toBe(false); // 8 days apart
    expect(dup(quantOf({ dupDays: 10 }), ":near-")).toBe(true);
    expect(dup(quantOf({ dupDays: 10, duplicateWindow: false }))).toBe(false);
  });
  it("follows the cadence switch for changed payment terms", () => {
    const old = [0, 1, 2].map((i) => invoice({ id: `t${i}-${n}`, number: `T-${i}`, date: `2026-0${i + 5}-01`, dueDate: `2026-0${i + 5}-31`.replace("-06-31", "-06-30"), createdAt: i + 1 }));
    const inv = invoice({ date: "2026-09-01", dueDate: "2026-09-10", createdAt: 9 });
    const terms = (q: QuantSettings) => run(inv, q, [...old, inv]).some((f) => f.id.endsWith(":terms-change"));
    expect(terms(quantOf({ cadenceShift: true }))).toBe(true);
    expect(terms(quantOf({ cadenceShift: false }))).toBe(false);
  });
  it("only runs Benford with 50 or more line items", () => {
    const skewed = (count: number) => Array.from({ length: count }, (_, i) => invoice({ id: `b${i}-${n}`, number: `BF-${i}`, date: `2026-01-${String(i + 1).padStart(2, "0")}`, dueDate: "2026-12-01", lines: [line("Item", "1", "9.00"), line("Other", "1", "9.50")], createdAt: i + 1 }));
    const fires = (count: number, on: boolean) => { const all = skewed(count), inv = all[all.length - 1]; return run(inv, quantOf({ benford: on }), all).some((f) => f.id.includes("forensic-benford")); };
    expect(fires(20, true)).toBe(false); // 40 lines: too few
    expect(fires(30, true)).toBe(true); // 60 lines, every leading digit is 9
    expect(fires(30, false)).toBe(false);
  });
});

describe("per-vendor and per-category overrides", () => {
  const q = quantOf({});
  q.overrides.categories.Software = { upper: { pct: 5, cap: 50 }, dupDays: 9 };
  q.overrides.vendors.v = { dupDays: 2 };
  it("lets the vendor beat the category, and the category beat the workspace", () => {
    const r = resolveQuant(q, { vendorId: "v", category: "Software" });
    expect(r.dupDays).toBe(2);
    expect(r.upper).toEqual({ pctBp: 500, capMinor: 50 });
    expect(resolveQuant(q, { vendorId: "other", category: "Software" }).dupDays).toBe(9);
    expect(resolveQuant(q, { vendorId: "other", category: "Telecom" }).dupDays).toBe(5);
  });
  it("says where a vendor's rules come from", () => {
    expect(ruleSource(q, "v", "Software")).toBe("vendor");
    expect(ruleSource(q, "x", "Software")).toBe("category");
    expect(ruleSource(q, "x", "Telecom")).toBe("global");
    expect(ruleSource(undefined, "x", "Telecom")).toBe("global");
  });
  it("changes a vendor's verdict without touching the others", () => {
    const state = createSeedState();
    const bad = invoice({ totalOff: "0.20" });
    const other = { ...invoice({ totalOff: "0.20", vendorId: "w", vendorName: "Other" }) };
    const base = { ...state, vendors: [vendor, { ...vendor, id: "w", name: "Other" }], invoices: [bad, other], contractRates: [], recovery: [], credits: [], decisions: {}, medicalBills: {} };
    const draft = quantOf({}); draft.overrides.vendors.v = { upper: { pct: 100, cap: 100 }, lower: { pct: 100, cap: 100 } };
    const impact = previewImpact(base as never, draft);
    expect(impact.bills).toBe(2);
    expect(impact.changed).toBe(1);
    expect(impact.likelyError).toEqual({ into: 0, out: 1 });
    expect(impact.examples[0]).toMatchObject({ id: bad.id, from: "LIKELY_ERROR", to: "CLEAR" });
  });
});

describe("what-if preview", () => {
  it("reports no change when nothing differs, and counts moves into and out of each verdict", () => {
    const state = createSeedState();
    const same = previewImpact(state, normalizeQuant(state.settings.quant));
    expect(same.changed).toBe(0);
    const bad = invoice({ totalOff: "0.20" });
    const base = { ...state, vendors: [vendor], invoices: [bad], contractRates: [], recovery: [], credits: [], decisions: {}, medicalBills: {} };
    const strict = previewImpact(base as never, quantOf({}, "strict"));
    expect(strict.changed).toBe(0); // already a likely error under Balanced
    const loose = previewImpact(base as never, quantOf({ upper: { pct: 100, cap: 100 }, lower: { pct: 100, cap: 100 } }));
    expect(loose.likelyError.out).toBe(1);
    expect(loose.review.into).toBe(0);
  });
});

describe("without stored controls the old behaviour is unchanged", () => {
  it("honours the legacy single tolerance", () => {
    const c = configFromSettings({ sensitivity: "balanced", disabledRules: [], tolerance: "0.05" });
    expect(c.roundingTolerance).toBe("0.05");
    expect(c.quant.upper.capMinor).toBe(1);
  });
});
