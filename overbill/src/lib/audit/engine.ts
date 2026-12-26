import { applyHold, holdOf } from "./reconcile-gate";
import { completenessFindings } from "./completeness";
import { patientMathFindings } from "./patient-math";
import { unitDeltaFindings } from "./unit-delta";
import { rateDriftFindings } from "./rate-drift";
import { quantOf } from "./quant-config";
import { deepFreeze } from "../freeze";
import { domainFindings } from "../domain";
import { quantOutlierFindings } from "./quant-outlier";
import { paymentArbitrageFindings } from "./payment-arbitrage";
import { roundingBiasFindings } from "./rounding-bias";
import { invoiceBiasFindings } from "./residual-bias";
import { wkiStaircaseFindings } from "./wki-staircase";
import { semanticNoveltyFindings } from "./semantic-novelty";
import { paymentGuardFindings } from "./payment-guard";
import { identifierFindings } from "./identifiers";
import { repeatChargeFindings } from "./dupes";
import { cusumChangePointFindings } from "./cusum";
import { creepFindings } from "../../quant/detect/creepFindings";
import { holtSeasonalFindings } from "./holt-smoothing";
import { unitDecompositionFindings } from "./unit-decomposition";
import { unitDimensionFindings } from "./unit-dimensions";
import { reconcileMathFindings } from "./reconcile-math";
import { vendorGraphFindings } from "./vendor-graph";
import { disguisedDuplicateFindings, splitChargeFindings } from "../econ/line-match";
import { forecastAnomalyFindings } from "./forecasting";
import { inflationIndexFindings } from "./inflation-index";
import { forensicAuditFindings } from "./forensics";
import { tacticFindings } from "./tactics";
import type { AuditFinding, AuditRule, Classification, Invoice, RuleId, UserSettings } from "../types";
import { driftFindings } from "./quant/drift";
import { shrinkflationFindings } from "./quant/units";
import { compareToHistory } from "./history";
import { D, Decimal } from "./money";
import { arithmeticRule } from "./rules/arithmetic";
import { contractRateRule } from "./rules/contract";
import { datesRule } from "./rules/dates";
import { duplicateInvoiceRule, duplicateLineRule } from "./rules/duplicates";
import { unexpectedFeeRule } from "./rules/fees";
import { priceHistoryRule } from "./rules/price";
import { taxRule } from "./rules/tax";
import { benfordFindings } from "./benford";
import { resolveQuant, type DetectorId } from "./quant-config";
import { priorInvoices } from "./history";
import { inputDetail } from "./input-detail";
import { toMinor } from "../engine/minor";
import { DEFAULT_CONFIG, SENSITIVITY_SCALE, type AuditConfig, type AuditContext, type AuditResult, type Rule } from "./types";

export const RULES: (AuditRule & { run: Rule })[] = deepFreeze([
  { id: "arithmetic", name: "Arithmetic", description: "Quantity × price, line sums and subtotal − discounts + tax + fees = total, with rounding tolerance.", run: arithmeticRule },
  { id: "tax", name: "Tax", description: "Tax amount against the stated rate(s); supports several rates on one invoice.", run: taxRule },
  { id: "duplicate_invoice", name: "Duplicate invoices", description: "Exact duplicates and suspicious near-duplicates by vendor, number, total and date.", run: duplicateInvoiceRule },
  { id: "duplicate_line", name: "Duplicate line items", description: "Identical repeated lines (same description, quantity and price).", run: duplicateLineRule },
  { id: "dates", name: "Dates & terms", description: "Invalid ranges, due before invoice date, future dates, changed payment terms.", run: datesRule },
  { id: "price_history", name: "Price history", description: "Compares against previous, average, 3- and 6-month baselines with configurable thresholds.", run: priceHistoryRule },
  { id: "contract_rate", name: "Contract rates", description: "Line prices against rates and expected amounts you entered.", run: contractRateRule },
  { id: "unexpected_fee", name: "Unexpected fees", description: "Fee lines that never appeared on this vendor's earlier invoices.", run: unexpectedFeeRule },
]);

export const RULE_META: AuditRule[] = RULES.map(({ id, name, description }) => ({ id, name, description }));

export function configFromSettings(s: Pick<UserSettings, "sensitivity" | "disabledRules"> & Partial<Pick<UserSettings, "thresholds" | "tolerance" | "quant">>, who?: { vendorId?: string; category?: string }): AuditConfig {
  const scale = s.sensitivity === "custom" ? 1 : SENSITIVITY_SCALE[s.sensitivity];
  const quant = resolveQuant(s.quant, who);
  // With Quant & Audit Controls stored, the cent allowance follows them; without, the old single tolerance keeps working.
  const roundingTolerance = s.quant ? (Math.min(quant.upper.capMinor, quant.lower.capMinor) / 100).toFixed(2) : s.tolerance || DEFAULT_CONFIG.roundingTolerance;
  return { ...DEFAULT_CONFIG, ...(s.thresholds ? { thresholds: s.thresholds } : {}), roundingTolerance, sensitivityScale: scale, disabledRules: s.disabledRules, quant };
}

/**
 * De minimis floor: a finding worth less than the floor (in the bill's minor units) is left out, unless the same check turned up
 * below the floor on each of the vendor's last N bills in a row. Integer minor-unit comparison only; floor 0 changes nothing.
 */
function applyFloor(invoice: Invoice, ctx: AuditContext, findings: AuditFinding[], depth = 0): AuditFinding[] {
  const { floorMinor, repeatN } = quantOf(ctx.config);
  if (floorMinor <= 0) return findings;
  const small = (f: AuditFinding) => !f.informational && D(f.amountAtRisk).gt(0) && toMinor(f.amountAtRisk, invoice.currency) < BigInt(floorMinor);
  if (!findings.some(small)) return findings;
  const checkKind = (f: AuditFinding) => `${f.ruleId}:${(f.id.split(":")[2] ?? "").split("-")[0]}`; // the check, not the line: line ids differ from bill to bill
  if (repeatN >= 2 && depth === 0) {
    const earlier = priorInvoices(invoice, ctx).slice(-(repeatN - 1));
    if (earlier.length === repeatN - 1) {
      const open = { ...ctx, config: { ...ctx.config, quant: { ...quantOf(ctx.config), floorMinor: 0 } } };
      const seenOn = earlier.map((p) => new Set(auditInvoice(p, open).findings.filter((f) => !f.informational && D(f.amountAtRisk).gt(0) && toMinor(f.amountAtRisk, p.currency) < BigInt(floorMinor)).map(checkKind)));
      return findings.filter((f) => !small(f) || seenOn.every((seen) => seen.has(checkKind(f))));
    }
  }
  return findings.filter((f) => !small(f));
}

const SEV = { high: 0, medium: 1, low: 2 } as const;

/** What needs real line items. Skipped on a SUMMARY_ONLY bill; bill-level checks (totals, tax, dates, duplicates, price history) still run. */
export const LINE_RULES: ReadonlySet<RuleId> = new Set<RuleId>(["duplicate_line", "unexpected_fee"]);
const LINE_DETECTORS: ReadonlySet<DetectorId> = new Set<DetectorId>(["unitDecomp", "shrinkflation", "novelty", "subsetSum"]);

/** Whether a finding id names this line. The line id must end the token: line "l1" is not line "l10". */
export function findingNamesLine(findingId: string, lineId: string): boolean {
  return findingId.endsWith(`-${lineId}`) || findingId.split(`line-${lineId}`).slice(1).some((rest) => !/^[\w-]/.test(rest));
}

export function classify(findings: AuditFinding[]): Classification {
  const real = findings.filter((f) => !f.informational);
  if (real.some((f) => f.classification === "LIKELY_ERROR")) return "LIKELY_ERROR";
  return real.length ? "REVIEW_NEEDED" : "CLEAR";
}

/** Pure, deterministic audit. No I/O, no LLM, no floating point money. */
export function auditInvoice(invoice: Invoice, ctx: AuditContext): AuditResult {
  const detail = inputDetail(invoice);
  const summary = detail === "SUMMARY_ONLY";
  const active = RULES.filter((r) => !ctx.config.disabledRules.includes(r.id as RuleId) && !(summary && LINE_RULES.has(r.id as RuleId)));
  const q = quantOf(ctx.config);
  // A detector is off when its switch is off; a statistical one also waits until the vendor has enough earlier bills.
  const on = (id: DetectorId) => q.detectors[id] !== false;
  const enough = priorInvoices(invoice, ctx).length >= q.minHistory;
  const run = (id: DetectorId, stat: boolean, f: () => AuditFinding[]) => (on(id) && (!stat || enough) && !(summary && LINE_DETECTORS.has(id)) ? f() : []);
  const forensic = [...(on("zscore") && enough || q.roundNumber ? forensicAuditFindings(invoice, ctx) : []), ...run("inflation", false, () => inflationIndexFindings(invoice, ctx)), ...run("forecast", true, () => forecastAnomalyFindings(invoice, ctx)), ...run("vendorGraph", false, () => vendorGraphFindings(invoice, ctx)), ...(summary ? [] : disguisedDuplicateFindings(invoice, ctx)), ...(summary ? [] : splitChargeFindings(invoice, ctx)), ...run("subsetSum", false, () => reconcileMathFindings(invoice)), ...run("mad", true, () => quantOutlierFindings(invoice, ctx)), ...run("unitDecomp", false, () => unitDecompositionFindings(invoice, ctx)), ...run("holt", true, () => holtSeasonalFindings(invoice, ctx)), ...run("paymentGuard", false, () => [...paymentGuardFindings(invoice, ctx), ...identifierFindings(invoice, ctx)]), ...run("novelty", false, () => semanticNoveltyFindings(invoice, ctx)), ...run("staircase", false, () => wkiStaircaseFindings(invoice, ctx)), ...run("roundingBias", false, () => [...roundingBiasFindings(invoice, ctx), ...invoiceBiasFindings(invoice)]), ...run("paymentArbitrage", false, () => paymentArbitrageFindings(invoice)), ...run("shrinkflation", false, () => shrinkflationFindings(invoice, ctx)), ...run("tactics", false, () => tacticFindings(invoice, ctx)), ...(summary ? [] : unitDimensionFindings(invoice)), ...benfordFindings(invoice, ctx)]
    .filter((f) => !ctx.config.disabledRules.includes(f.ruleId))
    .filter((f) => !f.id.includes(":forensic-zscore") || (on("zscore") && enough))
    .filter((f) => !f.id.includes(":forensic-round-") || q.roundNumber);
  const core = active.flatMap((r) => r.run(invoice, ctx));
  // The statistical price detectors (CUSUM, forecasting, inflation index, ...) are for increases the core rules miss. When a core
  // price or contract-rate finding already explains this invoice they would report, and add to the amount at stake, the same money again.
  // Only the exposure a core finding really covers is hidden: an invoice-level core finding covers the whole invoice, but a
  // contract-rate finding on one line must not hide an independent price rise on a different line.
  // Line ids in the finding id are exact; the quoted description is only a fallback, because two lines can share a description
  // and one finding must not mark the other as covered.
  const lineIdsIn = (f: AuditFinding) => {
    const byId = invoice.lineItems.filter((l) => findingNamesLine(f.id, l.id)).map((l) => l.id);
    if (byId.length) return byId;
    return invoice.lineItems.filter((l) => l.description.length >= 3 && f.evidence.some((e) => e.includes(`"${l.description}"`))).map((l) => l.id);
  };
  const coveredLines = new Set<string>();
  let wholeInvoiceExplained = false, wholeInvoiceAmount = D(0); // the largest money a whole-invoice price finding puts at stake
  for (const f of core) {
    if (f.ruleId !== "price_history" && f.ruleId !== "contract_rate") continue;
    const lines = f.ruleId === "contract_rate" ? lineIdsIn(f) : [];
    if (lines.length) lines.forEach((id) => coveredLines.add(id)); else { wholeInvoiceExplained = true; if (D(f.amountAtRisk).gt(wholeInvoiceAmount)) wholeInvoiceAmount = D(f.amountAtRisk); }
  }
  const itemLines = invoice.lineItems.filter((l) => l.kind === "item");
  // The digit-pattern hint shares the price_history rule id but says nothing about this bill's price: it neither hides nor is hidden by a price finding.
  const isHint = (f: AuditFinding) => f.id.includes(":forensic-benford");
  const alreadyCovered = (f: AuditFinding) => {
    if (f.ruleId !== "price_history" || isHint(f)) return false;
    if (wholeInvoiceExplained) return true;
    if (!coveredLines.size) return false;
    const lines = lineIdsIn(f);
    return lines.length ? lines.every((id) => coveredLines.has(id)) : itemLines.length === 1 && coveredLines.has(itemLines[0].id);
  };
  const drift = run("cusum", true, () => cusumChangePointFindings(invoice, ctx)).filter((f) => !ctx.config.disabledRules.includes(f.ruleId));
  // The threshold-hugging note on a fee the core fee rule already counts would put the same money at stake twice; keep the note, drop its amount.
  const feeCounted = new Set(core.filter((f) => f.ruleId === "unexpected_fee" && D(f.amountAtRisk).gt(0)).flatMap(lineIdsIn));
  // Sector rules (medical, tariff, usage log) sit between the core rules and the statistical detectors: the same money is only put at stake once.
  const isPrice = (f: AuditFinding) => /:dom-(tariff|flat-tier|prorate|promo-cliff)-/.test(f.id);
  const counted = new Set(core.filter((f) => D(f.amountAtRisk).gt(0)).flatMap(lineIdsIn));
  const domainLines = new Set<string>();
  const domain = domainFindings(invoice, ctx).map((f) => {
    if (!D(f.amountAtRisk).gt(0)) return f; // a notice with no money never hides a later amount on the same line
    // A price finding on the whole invoice already holds the money of a tariff or part-period finding. It says nothing about units never
    // delivered or amounts above what the insurer allows, so those keep their own figure (exposure is still capped at the bill total).
    // A tariff checked across several lines is only covered when every one of them is, and a whole-invoice rise can only be pinned on a bill with one item.
    const group = f.id.includes(":dom-tariff-group-");
    const lines = group ? invoice.lineItems.filter((l) => f.evidence.some((e) => e.startsWith(`Line "${l.description}":`))).map((l) => l.id) : lineIdsIn(f);
    const covered = (group ? lines.every((id) => counted.has(id)) : lines.some((id) => counted.has(id))) || (isPrice(f) && itemLines.length === 1 && wholeInvoiceAmount.gt(0) && D(f.amountAtRisk).lte(wholeInvoiceAmount));
    lines.forEach((id) => { counted.add(id); domainLines.add(id); });
    return covered ? { ...f, amountAtRisk: "0.00" } : f;
  });
  // A slow creep over many bills, reported only when nothing else already speaks about the price.
  const trend = drift.length || [...core, ...forensic].some((f) => f.ruleId === "price_history" && !isHint(f)) ? [] : run("trend", true, () => driftFindings(invoice, ctx)).filter((f) => !ctx.config.disabledRules.includes(f.ruleId));
  // The statement-to-statement rate check speaks only where no other price finding already names the line.
  const priced = new Set([...core, ...forensic].filter((f) => (f.ruleId === "price_history" || f.ruleId === "contract_rate") && !isHint(f)).flatMap(lineIdsIn));
  const deltas = summary || ctx.config.disabledRules.includes("price_history") ? [] : unitDeltaFindings(invoice, ctx).filter((f) => !lineIdsIn(f).some((id) => priced.has(id)));
  const patient = ctx.config.disabledRules.includes("arithmetic") ? [] : patientMathFindings(invoice, ctx.medical);
  // Rate drift over many bills stays quiet when a price check already speaks about this bill.
  const spoken = drift.length || trend.length || deltas.length || [...core, ...forensic].some((f) => f.ruleId === "price_history" && !isHint(f));
  const rateDrift = spoken || summary || ctx.config.disabledRules.includes("price_history") ? [] : run("cusum", true, () => rateDriftFindings(invoice, ctx)).filter((f) => !lineIdsIn(f).some((id) => priced.has(id)));
  // Unit-price change points on plain lines: only where no other price check has spoken.
  const creep = spoken || priced.size || summary || ctx.config.disabledRules.includes("price_history") ? [] : run("cusum", true, () => creepFindings(invoice, ctx));
  const extra = [...forensic, ...drift, ...trend, ...deltas, ...rateDrift, ...creep, ...patient].filter((f) => !alreadyCovered(f))
    .map((f) => {
      const lines = lineIdsIn(f);
      const repeat = (f.id.includes(":quant-barrier-") && lines.some((id) => feeCounted.has(id))) || (lines.length > 0 && lines.every((id) => domainLines.has(id)))
        || (f.ruleId === "price_history" && !lines.length && itemLines.length === 1 && domain.some((d) => isPrice(d) && D(d.amountAtRisk).gt(0)));
      return repeat ? { ...f, amountAtRisk: "0.00" } : f;
    });
  // A total-only bill has at most one stand-in line: a finding that names it would be a line-level claim about something never itemised.
  const lineClaim = (f: AuditFinding) => summary && f.ruleId !== "arithmetic" && f.ruleId !== "duplicate_invoice" && invoice.lineItems.some((l) => findingNamesLine(f.id, l.id));
  // Repeats hidden inside other bills yield the money to anything above that already counts the same line or bill.
  const repeats = repeatChargeFindings(invoice, ctx, [...core, ...domain, ...extra]).filter((f) => !ctx.config.disabledRules.includes(f.ruleId));
  const findings = applyHold(invoice, applyFloor(invoice, ctx, [...core, ...domain, ...extra, ...repeats].filter((f) => !lineClaim(f))))
    .sort((a, b) => (a.classification === b.classification ? 0 : a.classification === "LIKELY_ERROR" ? -1 : 1) || SEV[a.severity] - SEV[b.severity]);
  // A held bill already says why it is not clean.
  if (!holdOf(invoice)) findings.push(...completenessFindings(invoice, ctx.config.disabledRules));
  return {
    invoiceId: invoice.id,
    classification: classify(findings),
    findings,
    comparison: compareToHistory(invoice, ctx),
    rulesRun: active.map((r) => r.id),
    inputDetail: detail,
  };
}

/**
 * Amount at stake as a deduplicated union, not a sum of overlapping findings. Informational findings count for nothing.
 * Findings are grouped per invoice. Within an invoice, a finding that names an invoice line (see `findingNamesLine`) is
 * scoped to that line and only the largest amount per line counts; every other finding is invoice-wide and only the
 * largest of those counts. The invoice total is the larger of (sum of per-line maxima) and (largest invoice-wide amount),
 * so two detectors reporting the same overcharge on one line are counted once. Pass `invoices` (the ones the findings
 * belong to) to resolve line ids and cap each invoice at its total; without them every finding is treated as invoice-wide.
 */
export function dedupedAmountAtRisk(findings: AuditFinding[], invoices: Invoice[] = []): string {
  const byInvoice = new Map<string, AuditFinding[]>();
  for (const f of findings) if (!f.informational && D(f.amountAtRisk).gt(0)) byInvoice.set(f.invoiceId, [...(byInvoice.get(f.invoiceId) ?? []), f]);
  let grand = D(0);
  for (const [invoiceId, list] of byInvoice) {
    const inv = invoices.find((i) => i.id === invoiceId);
    const lineMax = new Map<string, Decimal>();
    let wide = D(0);
    for (const f of list) {
      const amt = D(f.amountAtRisk);
      const lines = inv ? inv.lineItems.filter((l) => findingNamesLine(f.id, l.id)).map((l) => l.id) : [];
      if (lines.length === 0) { if (amt.gt(wide)) wide = amt; continue; }
      const share = amt.div(lines.length);
      for (const id of lines) if (share.gt(lineMax.get(id) ?? D(0))) lineMax.set(id, share);
    }
    let perInvoice = Decimal.max(wide, [...lineMax.values()].reduce((a, b) => a.plus(b), D(0)));
    if (inv && D(inv.total).gt(0) && perInvoice.gt(inv.total)) perInvoice = D(inv.total);
    grand = grand.plus(perInvoice);
  }
  return grand.toFixed(2);
}
