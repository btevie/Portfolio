/** Turns saved bills and cases into the inputs of the level-4 modules. Read-only: nothing here creates or changes a finding. */
import { neumaierSum, welford } from "@/quant/level19/stable";
import { invoiceExposure } from "@/lib/data/selectors";
import { escalationFor } from "@/lib/escalation";
import { caseFigures } from "@/lib/recovery";
import { median, toCents } from "@/lib/quant/extreme/core";
import type { AppState, AuditFinding, Invoice } from "@/lib/types";
import { stopping, vendorSeries } from "@/quant/frontier";
import { usable, pricedLine } from "@/quant/frontier3";
import { fitDpmm } from "./dirichletMixture";
import { ASSUMED, LEVELS, solve, type Coop } from "./hjbControl";
import { roughness } from "./roughMeanReversion";
import { analyzeSpectrum } from "./rmtSpectrum";
import { ksdTest, tailVar } from "./steinDiscrepancy";
import { flow } from "./transferEntropy";

const MAX_VENDORS = 12, MAX_BILLS = 120, DAY = 86_400_000;
const sum = (v: number[]) => neumaierSum(v);
const kindCents = (i: Invoice, kind: "item" | "fee") => sum(i.lineItems.filter((l) => l.kind === kind).map((l) => toCents(l.total)));

function monthsBetween(first: string, last: string): string[] {
  const out: string[] = []; let [y, m] = first.split("-").map(Number);
  const end = last.split("-").map(Number);
  while (y < end[0] || (y === end[0] && m <= end[1])) { out.push(`${y}-${String(m).padStart(2, "0")}`); if (++m > 12) { m = 1; y++; } }
  return out;
}

/** Month-to-month change in each vendor's billed total, so a shared trend is not mistaken for a shared factor. Only bills up to this one count. */
export function billingSpectrum(inv: Invoice, all: Invoice[]) {
  const bills = usable(all, inv.currency).filter((i) => i.date <= inv.date);
  if (!bills.length) return null;
  const spend = new Map<string, { name: string; by: Map<string, number> }>();
  for (const b of bills) { const v = spend.get(b.vendorId) ?? { name: b.vendorName, by: new Map() }; v.by.set(b.date.slice(0, 7), (v.by.get(b.date.slice(0, 7)) ?? 0) + toCents(b.total)); spend.set(b.vendorId, v); }
  const vendors = [...spend.values()].sort((a, b) => sum([...b.by.values()]) - sum([...a.by.values()]) || a.name.localeCompare(b.name)).slice(0, MAX_VENDORS);
  const months = monthsBetween(bills.map((b) => b.date).sort()[0].slice(0, 7), inv.date.slice(0, 7));
  const levels = months.slice(0, -1).map((m) => vendors.map((v) => v.by.get(m) ?? 0)), X = levels.slice(1).map((r, t) => r.map((x, j) => x - levels[t][j]));
  const out = X.length >= 6 ? analyzeSpectrum(X) : null;
  if (!out) return { periods: X.length, vendors: vendors.length, out: null, names: [] as string[] };
  const names = out.spikes ? out.kept.map((k, i) => ({ name: vendors[k].name, w: out.loadings[i] })).sort((a, b) => Math.abs(b.w) - Math.abs(a.w)).slice(0, 3).map((e) => e.name) : [];
  return { periods: X.length, vendors: out.p, out, names };
}

/** Does this vendor's base charge lead its fees, or the reverse? Both series are per bill, oldest first. */
export function billingFlow(inv: Invoice, all: Invoice[]) {
  const s = vendorSeries(inv, all).slice(-MAX_BILLS);
  return { n: s.length, out: flow(s.map((i) => kindCents(i, "item")), s.map((i) => kindCents(i, "fee"))) };
}

/** Roughness of the unit price of the line seen on most of this vendor's bills. */
export function priceRoughness(inv: Invoice, all: Invoice[], ahead = 3) {
  const line = pricedLine(inv, all);
  if (!line) return null;
  const out = roughness(line.prices);
  return { line: line.key, n: line.prices.length, ahead, out, drift: out ? out.drift(ahead) : 0, last: line.prices[line.prices.length - 1] };
}

/** Share of this vendor's dispute cases that got any reply (smoothed), as a stand-in for how cooperative they are. */
export function cooperation(state: AppState, vendorId: string) {
  const asked = state.recovery.filter((r) => r.vendorId === vendorId && r.status !== "flagged" && r.status !== "dismissed");
  const answered = asked.filter((r) => r.status === "vendor_responded" || r.status === "credit_issued" || r.status === "recovered").length;
  const score = (answered + 1) / (asked.length + 2);
  return { score, cases: asked.length, level: (score < 0.4 ? 0 : score < 0.65 ? 1 : 2) as Coop };
}

/** The value-maximising next move for this bill's claim, from the window left to act in. */
export function holdPolicy(inv: Invoice, state: AppState, open: AuditFinding[], today: string) {
  const plan = stopping(inv, state, open, today);
  if (!plan) return null;
  if (plan.horizon.expired) return { expired: true as const };
  const rec = state.recovery.find((r) => r.invoiceId === inv.id && r.status !== "dismissed" && r.status !== "recovered");
  const claimCents = toCents((rec ? rec.amount : invoiceExposure(open, inv.total).toFixed(2)));
  if (claimCents <= 0) return null;
  const figures = rec && caseFigures(rec), share = figures && !figures.claimed.isZero() ? Math.max(0, Math.min(1, 1 - figures.resolved.div(figures.claimed).toNumber())) : 1;
  const level = share <= 0 ? 0 : Math.max(1, Math.ceil(share * LEVELS - 1e-9));
  const elapsedDays = (rec && escalationFor(rec, today)?.daysSinceSent) || 0, elapsed = Math.floor(elapsedDays / 7);
  const weeks = elapsed + Math.min(52, Math.max(1, Math.round(plan.horizon.weeks))); // the cap is on the weeks still left, not on elapsed plus left
  const coop = cooperation(state, inv.vendorId), params = { ...ASSUMED, claimCents, weeks };
  return { expired: false as const, claimCents, level, elapsedDays, weeks, coop, source: plan.horizon.source, ...solve(params, { week: elapsed, level, coop: coop.level }) };
}

/** One point per bill after the first: amount against the usual, tax rate, fee share, and gap against the usual gap. The bill itself is the target. */
export function billingRegimes(inv: Invoice, all: Invoice[]) {
  const s = vendorSeries(inv, all).slice(-60), hist = s.slice(0, -1);
  if (hist.length < 6) return { n: hist.length, out: null };
  const gap = (i: number) => Math.max(0, (Date.parse(s[i].date) - Date.parse(s[i - 1].date)) / DAY);
  const usualTotal = median(hist.map((i) => Number(i.total))) || 1, usualGap = median(hist.slice(1).map((_, k) => gap(k + 1))) || 1;
  const feat = (i: number): number[] => { const b = s[i], t = Number(b.total), tax = Number(b.taxAmount); return [t / usualTotal, t - tax > 0 ? tax / (t - tax) : 0, t > 0 ? kindCents(b, "fee") / 100 / t : 0, gap(i) / usualGap]; };
  const points = hist.slice(1).map((_, k) => feat(k + 1)), target = feat(s.length - 1);
  const stat = target.map((_, d) => { const { n, mean: m, m2 } = welford(points.map((r) => r[d])), sd = Math.sqrt(m2 / n); return { m, sd: Math.max(sd, 0.02 * Math.max(Math.abs(m), 0.01)) }; });
  const z = (r: number[]) => r.map((v, d) => (v - stat[d].m) / stat[d].sd);
  return { n: points.length, out: fitDpmm(points.map(z), z(target), { seed: `dpmm:${inv.id}` }) };
}

/** The gamma reference is used when every earlier bill is positive, otherwise the normal. Tail value is the 95% level from the earlier bills. */
export function tailDiscrepancy(inv: Invoice, all: Invoice[]) {
  const x = vendorSeries(inv, all).slice(-MAX_BILLS - 1, -1).map((i) => Number(i.total));
  if (x.length < 8) return { n: x.length, ksd: null, tail: null, current: Number(inv.total), over: false };
  const ksd = ksdTest(x, x.every((v) => v > 0) ? "gamma" : "normal", { seed: `ksd:${inv.id}` }) ?? ksdTest(x, "normal", { seed: `ksd:${inv.id}` }), tail = tailVar(x, 0.95), current = Number(inv.total);
  return { n: x.length, ksd, tail, current, over: !!tail && current > tail.varCf };
}
