/**
 * Per-detector precision/recall over hand-labelled audit cases run through the real `auditInvoice`.
 * Each case lists the detectors that MUST fire (`expect`) and extras that are acceptable side effects (`allow`).
 * Anything else that fires is a false positive. The table is printed; the test fails when a detector with golden positives
 * misses one (recall regression) or fires where nothing is expected (precision regression on a clean case).
 * Detectors that never fire on this set are listed so they are not mistaken for "covered".
 */
import { describe, expect, it } from "vitest";
import type { Invoice, Vendor } from "../../types";
import { auditInvoice } from "../engine";
import { ctx, invoice, line, monthly, vendor } from "./fixtures";

const KEY_DETECTORS: [RegExp, string][] = [
  [/cusum-/, "cusum"], [/ols-ci95/, "forecasting"], [/holt-/, "holt-smoothing"], [/quant-/, "quant-outlier"], [/tfidf-novel/, "semantic-novelty"],
  [/cpi-excess/, "inflation-index"], [/cross-vendor/, "vendor-graph"], [/binomial-rounding/, "rounding-bias"], [/forensic-/, "forensics"],
  [/nl-bik|nl-wki/, "wki-staircase"], [/trap-/, "billing-traps"], [/dp-subbundle/, "unit-decomposition"], [/iban-/, "payment-guard"],
  [/early-pay/, "payment-arbitrage"], [/kredietbeperking|nl-vat9/, "reconcile-math"], [/pvm-tukey/, "unit-decomposition"],
];
export const ALL_DETECTORS = ["arithmetic", "tax", "duplicate_invoice", "duplicate_line", "dates", "price_history", "contract_rate", "unexpected_fee",
  "cusum", "forecasting", "holt-smoothing", "quant-outlier", "semantic-novelty", "inflation-index", "vendor-graph", "rounding-bias", "forensics",
  "wki-staircase", "billing-traps", "unit-decomposition", "payment-guard", "payment-arbitrage", "reconcile-math"];

const detectorOf = (id: string, ruleId: string) => KEY_DETECTORS.find(([re]) => re.test(id.slice(id.indexOf(":") + 1)))?.[1] ?? ruleId;

interface Case { name: string; inv: Invoice; history: Invoice[]; vendor?: Vendor; expect: string[]; allow?: string[] }

const flat = monthly(["100", "100", "100", "100", "100", "100"]);
const slow = monthly(["100", "101", "102", "103", "104", "105", "106", "107"], { year: 2025 });
const dupOriginal = invoice({ number: "DUP-1", date: "2026-10-01" });
const feeInv = invoice({ lines: [line("Plan", "1", "100"), line("Incassokosten", "1", "90", { kind: "fee" })] });

const CASES: Case[] = [
  { name: "clean flat subscription", inv: monthly(["100"], { startMonth: 7 })[0], history: flat, expect: [] },
  { name: "60% jump on a fixed plan", inv: monthly(["160"], { startMonth: 7 })[0], history: flat, expect: ["price_history"] },
  { name: "line total off quantity x price", inv: invoice({ lines: [line("Seats", "12", "9.50", { total: "124.00" })] }), history: [], expect: ["arithmetic"] },
  { name: "collection fee above BIK cap", inv: feeInv, history: [], expect: ["wki-staircase", "billing-traps"] },
  { name: "slow creep over 8 months", inv: monthly(["110"], { startMonth: 9, year: 2025 })[0], history: slow, expect: ["cusum", "forensics"], allow: ["dates"] },
  { name: "unfamiliar charge label", inv: invoice({ date: "2026-07-01", lines: [line("Zxqv surcharge quorum", "1", "100")] }), history: flat, expect: ["semantic-novelty", "unexpected_fee"], allow: ["dates"] },
  { name: "30% yearly hike on EUR bill (CBS CPI)", inv: invoice({ date: "2026-10-01", lines: [line("Plan", "1", "130")] }), history: [invoice({ date: "2025-10-01", lines: [line("Plan", "1", "100")] })], expect: ["inflation-index"] },
  { name: "same hike on a USD bill: no EUR benchmark applies", inv: invoice({ currency: "USD", date: "2026-10-01", lines: [line("Plan", "1", "130")] }), history: [invoice({ currency: "USD", date: "2025-10-01", lines: [line("Plan", "1", "100")] })], expect: [] },
  { name: "due date before invoice date", inv: invoice({ date: "2026-10-20", dueDate: "2026-10-05" }), history: [], expect: ["dates"] },
  { name: "same line billed twice", inv: invoice({ lines: [line("Hosting", "1", "50.00"), line("Hosting", "1", "50.00")] }), history: [], expect: ["duplicate_line"], allow: ["unit-decomposition"] },
  { name: "tax amount not matching the rate", inv: invoice({ taxAmount: "30.00", total: "130.00" }), history: [], expect: ["tax"], allow: ["arithmetic"] },
  { name: "same invoice number uploaded twice", inv: invoice({ number: "DUP-1", date: "2026-10-01" }), history: [dupOriginal], expect: ["duplicate_invoice"], allow: ["duplicate_line"] },
];

interface Tally { seen: number; tp: number; fp: number; fn: number }

describe("audit golden eval", () => {
  const tally = new Map<string, Tally>(ALL_DETECTORS.map((d) => [d, { seen: 0, tp: 0, fp: 0, fn: 0 }]));
  const problems: string[] = [];

  for (const c of CASES) {
    it(c.name, () => {
      const r = auditInvoice(c.inv, ctx([...c.history, c.inv], c.vendor ?? vendor));
      const fired = new Set(r.findings.filter((f) => !f.informational).map((f) => detectorOf(f.id, f.ruleId)));
      const allowed = new Set([...c.expect, ...(c.allow ?? [])]);
      for (const d of fired) { const t = tally.get(d) ?? { seen: 0, tp: 0, fp: 0, fn: 0 }; tally.set(d, t); t.seen++; if (c.expect.includes(d)) t.tp++; else if (!allowed.has(d)) { t.fp++; problems.push(`${c.name}: unexpected ${d}`); } }
      for (const d of c.expect) if (!fired.has(d)) { tally.get(d)!.fn++; problems.push(`${c.name}: missed ${d}`); }
      expect(problems.filter((p) => p.startsWith(c.name))).toEqual([]);
    });
  }

  it("reports per-detector precision / recall and the detectors that never fire", () => {
    const rows = [...tally.entries()].map(([d, t]) => ({ detector: d, fires: t.seen, tp: t.tp, fp: t.fp, fn: t.fn,
      precision: t.tp + t.fp ? (t.tp / (t.tp + t.fp)).toFixed(2) : "-", recall: t.tp + t.fn ? (t.tp / (t.tp + t.fn)).toFixed(2) : "-" }));
    console.table(rows);
    const never = rows.filter((r) => r.fires === 0).map((r) => r.detector);
    console.log(`Detectors that never fire on the golden set: ${never.join(", ")}`);
    const regressed = rows.filter((r) => r.tp + r.fn > 0 && r.fn > 0);
    expect(regressed.map((r) => r.detector)).toEqual([]);
    expect(rows.filter((r) => r.fp > 0).map((r) => r.detector)).toEqual([]);
    // The cases above must keep covering the headline detectors.
    for (const d of ["arithmetic", "price_history", "cusum", "inflation-index", "wki-staircase", "semantic-novelty"]) expect(tally.get(d)!.tp).toBeGreaterThan(0);
  });
});
