/**
 * Persistent drift in a vendor's per-unit rate, over many bills: cents per unit of a medical code, or cents per 30 days of a service
 * with a printed period. Page–Hinkley on each rate's distance from its first three readings, in whole basis points (BigInt), so a
 * slow climb that never jumps still shows. A question only: no money is put at stake.
 */
import { toMinor, fromMinor } from "../engine/minor";
import { lineCode } from "../medical-tracking";
import type { AuditFinding, Invoice } from "../types";
import { priorInvoices } from "./history";
import { D, formatMoney } from "./money";
import { parseISO } from "./normalize";
import { makeFinding } from "./rules/util";
import { periodsOf } from "./tactics/util";
import type { AuditContext } from "./types";

const ZERO = BigInt(0), BPS = BigInt(10_000), SCALE = BigInt(1_000_000);

/** Earlier bills the drift test reads. */
const WINDOW = 12;

export interface Drift { at: number; baseline: bigint; latest: bigint }
/**
 * `rates` oldest first. Fires when the statistic is above `limit` and the last `persist` readings all sit more than `slack` above the
 * baseline (the mean of the first three), so one spike or a rate that came back down stays quiet. All in basis points.
 */
export function pageHinkley(rates: readonly bigint[], { slack = BigInt(100), limit = BigInt(800), persist = 2 } = {}): Drift | null {
  if (rates.length < 3 + persist) return null;
  const baseline = (rates[0] + rates[1] + rates[2]) / BigInt(3);
  if (baseline <= ZERO) return null;
  const dev = rates.map((r) => ((r - baseline) * BPS) / baseline);
  let sum = ZERO, m = ZERO, low = ZERO, at = -1;
  dev.forEach((x, i) => {
    sum += x;
    m += x - sum / BigInt(i + 1) - slack;
    if (m <= low) { low = m; at = -1; } else if (at < 0 && x > slack) at = i;
  });
  if (m - low <= limit || at < 0 || !dev.slice(-persist).every((x) => x > slack)) return null;
  return { at, baseline, latest: rates[rates.length - 1] };
}

interface Rate { label: string; unit: string; scaled: bigint }
const cache = new WeakMap<Invoice, Map<string, Rate>>();
/** One rate per code or service on a bill, in millionths of a minor unit. Lines sharing a key are pooled. */
function ratesOf(inv: Invoice): Map<string, Rate> {
  let out = cache.get(inv);
  if (out) return out;
  const pools = new Map<string, { label: string; unit: string; minor: bigint; per: bigint }>();
  const periods = new Map(periodsOf(inv).map((x) => [x.l.id, x]));
  for (const l of inv.lineItems) {
    if (l.kind !== "item" || !D(l.quantity).gt(0) || !D(l.quantity).isInteger() || !D(l.total).gt(0)) continue;
    const code = inv.medical ? lineCode(l.description) : null, dated = periods.get(l.id);
    let key: string, unit: string, per = BigInt(D(l.quantity).toFixed(0)), minor = toMinor(l.total, inv.currency);
    if (code) { key = `code:${code}`; unit = "per unit"; }
    else if (dated) {
      key = `days:${dated.key}`; unit = "per 30 days";
      // A whole calendar month is one month whatever its length, so February is not a price rise.
      const d = dated.p.days;
      if (d < 28 || d > 31) { minor *= BigInt(30); per *= BigInt(d); }
    } else continue;
    const p = pools.get(key);
    if (p) { p.minor += minor; p.per += per; } else pools.set(key, { label: l.description, unit, minor, per });
  }
  cache.set(inv, (out = new Map([...pools].map(([k, p]) => [k, { label: p.label, unit: p.unit, scaled: (p.minor * SCALE) / p.per }]))));
  return out;
}

export function rateDriftFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  if (inv.isCredit) return [];
  const mine = ratesOf(inv);
  if (!mine.size) return [];
  const prior = priorInvoices(inv, ctx).filter((p) => !p.isCredit && p.currency === inv.currency && parseISO(p.date) !== null)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  const money = (scaled: bigint) => formatMoney(fromMinor((scaled + SCALE / BigInt(2)) / SCALE, inv.currency), inv.currency);
  const out: AuditFinding[] = [];
  for (const [key, rate] of mine) {
    const series = prior.flatMap((p) => { const r = ratesOf(p).get(key); return r ? [{ number: p.number, scaled: r.scaled }] : []; }).slice(-WINDOW);
    const hit = pageHinkley([...series.map((s) => s.scaled), rate.scaled]);
    if (!hit) continue;
    const since = series[hit.at]?.number ?? inv.number;
    out.push(makeFinding(inv, {
      ruleId: "price_history", key: `rate-drift-${key.replace(/[^\w]+/g, "-")}`, classification: "REVIEW_NEEDED", severity: "low",
      title: `Rate has drifted up and stayed up: "${rate.label}"`,
      explanation: `The rate ${rate.unit} was ${money(hit.baseline)} on the first three bills compared and is ${money(hit.latest)} now. It moved from bill ${since} and has not come back.`,
      expected: `${money(hit.baseline)} ${rate.unit}`, actual: `${money(hit.latest)} ${rate.unit}`, difference: "Rate drift",
      evidence: [`${series.length + 1} bills compared, baseline from the first three`, `Drift starts on bill ${since}`],
      confidence: "medium", confidenceReason: "Page–Hinkley change-point test on the rates printed on your own bills.",
      uncertainty: "An agreed indexation, a plan change or a different mix of services can explain it.",
      recommendedAction: "Ask when the rate changed and where you were told.",
    }));
  }
  return out;
}
