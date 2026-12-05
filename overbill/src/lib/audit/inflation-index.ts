import { INFLATION_DATA, lookupYear } from "../rules-data";
import type { AuditFinding, Invoice } from "../types";
import { netOf, priorInvoices } from "./history";
import { D, formatMoney, str2 } from "./money";
import { daysBetween, parseISO } from "./normalize";
import type { AuditContext } from "./types";
import { makeFinding, taxFactor, withTax } from "./rules/util";

/** Back-compat view of the dated data in rules-data. */
export const BENCHMARK_INFLATION_PCT: Record<number, { nlCbs: number; euHicp: number }> = Object.fromEntries(INFLATION_DATA.map((e) => [e.year, { nlCbs: e.nlCbs, euHicp: e.euHicp }]));

const INDEXATION_WORDS = /\b(indexatie|prijsindexatie|cpi|inflatie|inflatiecorrectie|indexation|inflation adjustment|annual price adjustment)\b/i;

/**
 * Benchmark inflation for a year. Only EUR invoices have a benchmark (Dutch CBS CPI): there is no like-for-like rate for other
 * currencies here, so they return null instead of being labelled with a euro-area index. `stale` is true when the data year is
 * older than the invoice year; the rate is then an older year's figure and must not back a high-confidence claim.
 */
export function benchmarkRateForYear(year: number, currency: string): { rate: number; label: string; stale: boolean; dataYear: number } | null {
  if (currency !== "EUR") return null;
  const { entry, stale } = lookupYear(INFLATION_DATA, year);
  if (!entry) return null;
  return { rate: entry.nlCbs, label: `Dutch CBS CPI (${entry.year}: ${entry.nlCbs}%)`, stale, dataYear: entry.year };
}

export function inflationIndexFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  const out: AuditFinding[] = [];
  const invMs = parseISO(inv.date);
  if (invMs === null) return out;

  const year = Number(inv.date.slice(0, 4));
  const bench = benchmarkRateForYear(year, inv.currency);
  if (!bench) return out;
  const m = (v: string) => formatMoney(v, inv.currency);

  const prior = priorInvoices(inv, ctx);
  if (prior.length === 0) return out;

  // Find a comparable invoice from ~11 to 14 months earlier (year-over-year renewal)
  const yoyPeer = [...prior]
    .reverse()
    .find((p) => {
      const pMs = parseISO(p.date);
      if (pMs === null) return false;
      const gap = daysBetween(pMs, invMs);
      return gap >= 320 && gap <= 420;
    });

  const baselineInv = yoyPeer ?? prior[prior.length - 1];
  const prevNet = netOf(baselineInv);
  const currNet = netOf(inv);
  if (prevNet.lte(0) || currNet.lte(prevNet)) return out;

  const actualPct = currNet.minus(prevNet).div(prevNet).times(100);
  const excessPts = actualPct.minus(D(bench.rate));
  const mentionsIndexation = inv.lineItems.some((l) => INDEXATION_WORDS.test(l.description));

  // Trigger when vendor blames CPI/indexation OR year-over-year increase exceeds benchmark inflation by > 2.0 percentage points
  const shouldFlag =
    (mentionsIndexation && excessPts.gt("1.0")) ||
    (yoyPeer !== undefined && excessPts.gt("2.0") && ctx.vendor?.billing !== "variable");

  if (!shouldFlag) return out;

  const fairInflationTotal = prevNet.times(D(bench.rate).div(100).plus(1));
  const excessAmount = currNet.minus(fairInflationTotal);
  if (excessAmount.lte(0)) return out;

  out.push(makeFinding(inv, {
    ruleId: "price_history",
    key: `cpi-excess-${year}`,
    classification: "REVIEW_NEEDED",
    ...(bench.stale ? { informational: true as const } : {}),
    severity: bench.stale ? "low" : excessPts.gte("5.0") ? "high" : "medium",
    title: `Price hike (+${actualPct.toFixed(1)}%) exceeds ${bench.label} by +${excessPts.toFixed(1)} pts`,
    explanation: `${inv.vendorName} increased net charges from ${m(str2(prevNet))} (${baselineInv.date}) to ${m(str2(currNet))} (+${actualPct.toFixed(1)}%), outpacing ${bench.label} by ${excessPts.toFixed(1)} percentage points (${m(str2(excessAmount))} above pure inflation).`,
    expected: `${m(str2(fairInflationTotal))} (+${bench.rate}% inflation)`,
    actual: `${m(str2(currNet))} (+${actualPct.toFixed(1)}%)`,
    difference: formatMoney(str2(excessAmount), inv.currency, { signed: true }),
    evidence: [
      `Baseline invoice ${baselineInv.number} (${baselineInv.date}): ${m(str2(prevNet))}`,
      `Current invoice ${inv.number} (${inv.date}): ${m(str2(currNet))} (+${actualPct.toFixed(1)}%)`,
      `Reference inflation: ${bench.label} → real excess +${excessPts.toFixed(1)} percentage points`,
    ],
    confidence: bench.stale ? "low" : "medium",
    confidenceReason: bench.stale
      ? `Benchmark data is stale: the newest inflation figure held is for ${bench.dataYear}, but this invoice is from ${year}. Treat the comparison as indicative only.`
      : "The invoice totals are exact, but the benchmark is an annual national average and the vendor's contract terms are unknown, so this is a prompt to check, not a finding of error.",
    uncertainty: "A vendor's contract may permit CPI + a fixed surcharge (e.g., CPI + 2%), or the bill may include upgraded scope/seats.",
    recommendedAction: `Ask ${inv.vendorName} to justify the +${excessPts.toFixed(1)}% real increase above ${bench.label}, or request an adjustment aligned with actual CPI.`,
    amountAtRisk: bench.stale ? "0.00" : withTax(excessAmount, taxFactor(inv, inv.taxRate)),
  }));

  return out;
}
