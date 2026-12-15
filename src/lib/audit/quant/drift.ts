import { quantOf } from "../quant-config";
import type { AuditFinding, Invoice } from "../../types";
import { netOf, priorInvoices } from "../history";
import { D, formatMoney, str2 } from "../money";
import { parseISO } from "../normalize";
import { makeFinding, taxFactor, withTax } from "../rules/util";
import type { AuditContext } from "../types";
import { median } from "./stats";

/** Theil–Sen: the median of all pairwise slopes, so one spike cannot steer the trend. */
export function theilSen(points: { x: number; y: number }[]): { slope: number; intercept: number } | null {
  const slopes: number[] = [];
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) if (points[j].x !== points[i].x) slopes.push((points[j].y - points[i].y) / (points[j].x - points[i].x));
  if (!slopes.length) return null;
  const slope = median(slopes);
  return { slope, intercept: median(points.map((p) => p.y - slope * p.x)) };
}

/** A clean step: every later value sits above every earlier one by at least `minPct`. Needs 2 values on each side. */
export function detectStep(values: number[], minPct = 5): { at: number; before: number; after: number } | null {
  let best: { at: number; before: number; after: number } | null = null;
  for (let at = 2; at <= values.length - 2; at++) {
    const a = values.slice(0, at), b = values.slice(at), before = median(a), after = median(b);
    if (before > 0 && Math.min(...b) > Math.max(...a) && ((after - before) / before) * 100 >= minPct && (!best || after - before > best.after - best.before)) best = { at, before, after };
  }
  return best;
}

/** Silent rate creep or an expired promo, for fixed-price vendors with at least 5 bills including this one. */
export function driftFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  if (ctx.vendor?.billing === "variable") return [];
  const series = [...priorInvoices(inv, ctx).filter((p) => p.currency === inv.currency && parseISO(p.date) !== null).sort((a, b) => a.date.localeCompare(b.date)), inv];
  if (series.length < 5 || parseISO(inv.date) === null) return [];
  const ys = series.map((i) => netOf(i).toNumber()), xs = series.map((i) => parseISO(i.date)! / 86_400_000 / 30);
  const creepLevel = quantOf(ctx.config).creep; // 1 (calm) to 5 (jumpy); 3 keeps the classic 5% step and 8% creep limits
  const step = detectStep(ys, 8 - creepLevel), fit = theilSen(xs.map((x, n) => ({ x, y: ys[n] })));
  if (!fit || ys[0] <= 0) return [];
  const rises = ys.slice(1).filter((y, n) => y > ys[n]).length, falls = ys.slice(1).filter((y, n) => y < ys[n]).length;
  const baseline = step ? step.before : median(ys.slice(0, 2));
  const current = ys[ys.length - 1], excess = current - baseline;
  const creep = !step && fit.slope > 0 && falls === 0 && rises >= 3 && (excess / baseline) * 100 >= 14 - 2 * creepLevel;
  if ((!step && !creep) || excess <= 0) return [];
  const money = (v: number) => formatMoney(v.toFixed(2), inv.currency);
  return [makeFinding(inv, {
    ruleId: "price_history", key: step ? "drift-step" : "drift-creep",
    classification: "REVIEW_NEEDED", severity: (excess / baseline) * 100 >= 20 ? "high" : "medium",
    title: step ? `Price stepped up from ${money(step.before)} and stayed there` : `Slow price creep: about ${money(fit.slope)} more each month`,
    explanation: step ? `From ${series[step.at].date}, every bill from ${inv.vendorName} is higher than every bill before it. This is the pattern of an expired promo or an unannounced rate change.` : `${inv.vendorName}'s bills only ever rise. The Theil–Sen trend is ${money(fit.slope)} per month.`,
    expected: money(baseline), actual: money(current), difference: formatMoney(excess.toFixed(2), inv.currency, { signed: true }),
    evidence: [`Theil–Sen slope: ${fit.slope.toFixed(4)} per 30 days over ${series.length} bills`, step ? `Step: median ${step.before.toFixed(2)} → ${step.after.toFixed(2)} at ${series[step.at].date}` : `Rises ${rises}, falls ${falls}`],
    confidence: step && series.length >= 6 ? "high" : "medium", confidenceReason: "Median-of-slopes trend and a non-overlapping step test over your own bills.",
    uncertainty: "An agreed price change or extra usage looks the same.", recommendedAction: "Ask what changed and when you agreed to it.",
    amountAtRisk: withTax(D(str2(D(excess.toFixed(2)))), taxFactor(inv)),
  })];
}
