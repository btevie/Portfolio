import { D, Decimal, formatMoney, isValidDecimal, str2 } from "./audit/money";
import { daysBetween, normalizeDescription, normalizeVendor, parseISO } from "./audit/normalize";
import { isSimulated } from "./evidence";
import { caseFigures } from "./recovery";
import { creditedByInvoice, creditedForCopies } from "./credits";
import { dedupeCopies, today } from "./data/selectors";
import { cycleDays } from "./dispute-analytics";
import type { AppState, AuditFinding, Currency, Invoice, RecoveryRecord, Vendor } from "./types";

const cents = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/* ---------- 1. Price-vs-volume bridge: why did this bill change? ---------- */

export interface BridgeLine { description: string; qtyDelta: string; priorRate: string; currentRate: string }
export interface BillBridge {
  currency: Currency;
  /** Current total minus prior total. usage + rate + fees === delta, to the cent. */
  delta: string;
  /** Change in quantity × prior unit rate, on lines present on both bills. */
  usage: string;
  /** Current quantity × change in unit rate, on lines present on both bills. */
  rate: string;
  /** Everything else: new or dropped lines, fees, discounts and tax. */
  fees: string;
  lines: BridgeLine[];
  sentence: string;
}

function unitLines(inv: Invoice) {
  const m = new Map<string, { qty: Decimal; total: Decimal; description: string }>();
  for (const l of inv.lineItems) {
    if (l.kind !== "item" || !isValidDecimal(l.quantity) || !isValidDecimal(l.total)) continue;
    const qty = D(l.quantity), key = normalizeDescription(l.description);
    if (qty.lte(0) || key.length < 3) continue;
    const prev = m.get(key);
    m.set(key, { qty: (prev?.qty ?? D(0)).plus(qty), total: (prev?.total ?? D(0)).plus(D(l.total)), description: l.description });
  }
  return m;
}

/** Splits the change between two bills from one vendor (same currency) into usage, unit-rate and everything-else effects. Returns null if they are not comparable. */
export function billBridge(prior: Invoice, current: Invoice): BillBridge | null {
  if (prior.currency !== current.currency || !isValidDecimal(prior.total) || !isValidDecimal(current.total)) return null;
  const a = unitLines(prior), b = unitLines(current);
  let usage = D(0), rate = D(0);
  const lines: BridgeLine[] = [];
  for (const [key, cur] of b) {
    const old = a.get(key);
    if (!old) continue;
    const oldRate = old.total.div(old.qty), curRate = cur.total.div(cur.qty);
    const u = cur.qty.minus(old.qty).times(oldRate);
    usage = usage.plus(u);
    rate = rate.plus(cur.total.minus(old.total).minus(u)); // = current qty × rate change, with no rounding drift
    lines.push({ description: cur.description, qtyDelta: cur.qty.minus(old.qty).toFixed(2), priorRate: oldRate.toFixed(4), currentRate: curRate.toFixed(4) });
  }
  const delta = cents(D(current.total).minus(D(prior.total)));
  const usage2 = cents(usage), rate2 = cents(rate);
  const fees2 = delta.minus(usage2).minus(rate2); // residual, so the three always add up exactly
  const m = (v: Decimal.Value) => formatMoney(v, current.currency, { signed: true });
  const top = lines.slice().sort((x, y) => Math.abs(Number(y.qtyDelta)) - Math.abs(Number(x.qtyDelta)))[0];
  const parts: string[] = [];
  if (!usage2.isZero()) parts.push(`${m(usage2)} from ${usage2.gt(0) ? "higher" : "lower"} usage${top && !D(top.qtyDelta).isZero() ? ` (${D(top.qtyDelta).gt(0) ? "+" : ""}${D(top.qtyDelta).toFixed(0)} units)` : ""}`);
  if (!rate2.isZero()) {
    const r = lines.slice().sort((x, y) => Math.abs(Number(D(y.currentRate).minus(y.priorRate))) - Math.abs(Number(D(x.currentRate).minus(x.priorRate))))[0];
    parts.push(`${m(rate2)} from a ${rate2.gt(0) ? "unit-rate rise" : "unit-rate cut"}${r ? ` (${formatMoney(r.priorRate, current.currency)} to ${formatMoney(r.currentRate, current.currency)} per unit)` : ""}`);
  }
  if (!fees2.isZero()) parts.push(`${m(fees2)} from new or changed fees, discounts or tax`);
  const sentence = delta.isZero() && parts.length === 0
    ? "The total did not change."
    : `Your bill ${delta.gte(0) ? "rose" : "fell"} ${m(delta)}${parts.length ? `: ${parts.join(", and ")}` : ""}.`;
  return { currency: current.currency, delta: delta.toFixed(2), usage: usage2.toFixed(2), rate: rate2.toFixed(2), fees: fees2.toFixed(2), lines, sentence };
}

/* ---------- 2. Annualised creep and a forward forecast with bands ---------- */

export interface CreepImpact { monthlyDelta: string; annual: string; currency: Currency; sentence: string }

const ordered = (invs: Invoice[]) => invs.filter((i) => !i.isCredit && !isSimulated(i) && parseISO(i.date) !== null).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);

/** Compares the last 3 bills with the 3 before them. A rise of 3% or more is "creep"; the yearly cost is the monthly rise × 12. Needs 6 bills of one vendor and one currency. */
export function annualizedCreep(invoices: Invoice[]): CreepImpact | null {
  const list = ordered(invoices);
  if (list.length < 6) return null;
  const currency = list[0].currency;
  if (list.some((i) => i.currency !== currency)) return null;
  const mean = (xs: Invoice[]) => xs.reduce((t, i) => t.plus(D(i.total)), D(0)).div(xs.length);
  const recent = mean(list.slice(-3)), before = mean(list.slice(-6, -3));
  const delta = recent.minus(before);
  if (before.lte(0) || delta.div(before).lt("0.03")) return null;
  const monthly = cents(delta), annual = cents(delta.times(12));
  return { monthlyDelta: monthly.toFixed(2), annual: annual.toFixed(2), currency,
    sentence: `If left unchallenged, this ${formatMoney(monthly, currency)}/mo creep will cost you ${formatMoney(annual, currency)} over the next 12 months.` };
}

export interface ForecastPoint { step: number; mean: number; lo80: number; hi80: number; lo95: number; hi95: number }

/** Holt linear-trend smoothing; the bands come from the one-step-ahead errors and widen with the square root of the horizon. Needs 6 months. */
export function forecastWithBands(series: number[], horizon = 6): ForecastPoint[] | null {
  if (series.length < 6 || series.some((x) => !Number.isFinite(x))) return null;
  const alpha = 0.5, beta = 0.3;
  let level = series[0], trend = series[1] - series[0];
  const errors: number[] = [];
  for (let t = 1; t < series.length; t++) {
    const pred = level + trend;
    errors.push(series[t] - pred);
    const nl = alpha * series[t] + (1 - alpha) * pred;
    trend = beta * (nl - level) + (1 - beta) * trend;
    level = nl;
  }
  const sigma = Math.sqrt(errors.reduce((t, e) => t + e * e, 0) / Math.max(1, errors.length - 2));
  return Array.from({ length: horizon }, (_, i) => {
    const h = i + 1, mean = Math.max(0, level + h * trend), w = sigma * Math.sqrt(h);
    return { step: h, mean, lo80: Math.max(0, mean - 1.2816 * w), hi80: mean + 1.2816 * w, lo95: Math.max(0, mean - 1.96 * w), hi95: mean + 1.96 * w };
  });
}

/* ---------- 3. Vendor reliability score ---------- */

export interface ReliabilityScore { score: number; label: string; badge: string; parts: { accuracy: number; stability: number; creep: number; recovery: number }; enough: boolean }
const MATH_RULES = new Set(["arithmetic", "tax", "duplicate_invoice", "duplicate_line"]);

function medianOf(xs: number[]): number { const s = [...xs].sort((a, b) => a - b), n = s.length; return n === 0 ? 0 : n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }

/** 0–100, deterministic. Accuracy 40, price stability 25, surcharge creep 20, dispute recovery 15. A rating of the bills, not a verdict on the company. */
export function vendorReliability(vendor: Vendor, state: AppState, findingsByInvoice: Record<string, AuditFinding[]>): ReliabilityScore {
  const mine = state.invoices.filter((i) => i.vendorId === vendor.id && !i.isCredit && !isSimulated(i));
  const fs = (i: Invoice) => (findingsByInvoice[i.id] ?? []).filter((f) => !f.informational && state.decisions[f.id] !== "dismissed");
  const n = mine.length;
  const accuracy = n ? mine.filter((i) => !fs(i).some((f) => MATH_RULES.has(f.ruleId))).length / n : 1;
  const totals = mine.filter((i) => parseISO(i.date) !== null).map((i) => Number(i.total)).filter(Number.isFinite);
  const med = medianOf(totals), mad = medianOf(totals.map((x) => Math.abs(x - med)));
  const stability = totals.length >= 3 && med > 0 ? Math.max(0, 1 - Math.min(1, (1.4826 * mad) / med / 0.5)) : 1;
  const creep = n ? 1 - mine.filter((i) => fs(i).some((f) => f.ruleId === "unexpected_fee")).length / n : 1;
  const cases = state.recovery.filter((r) => r.vendorId === vendor.id && r.status !== "dismissed");
  const won = cases.filter((r) => caseFigures(r).resolved.gt(0)).length;
  const recovery = cases.length ? won / cases.length : 1;
  const score = Math.max(0, Math.min(100, Math.round(100 * (0.4 * accuracy + 0.25 * stability + 0.2 * creep + 0.15 * recovery))));
  const enough = n >= 3;
  const label = !enough ? "Too early to rate" : score >= 90 ? "Very steady" : score >= 75 ? "Reliable" : score >= 60 ? "Prices creeping up" : "Check every bill";
  return { score, label, badge: enough ? `${score}/100 · ${label}` : label, parts: { accuracy, stability, creep, recovery }, enough };
}

/* ---------- 4. Overlapping coverage across vendors ---------- */

export interface Overlap { group: string; vendors: string[]; lines: { vendor: string; description: string; invoiceId: string }[]; sentence: string }

const GROUPS: { group: string; re: RegExp }[] = [
  { group: "Device cover", re: /toestelverzeker|device\s+(?:protection|insurance|cover)|phone\s+insurance|gadget\s+(?:cover|insurance)|apple\s*care|handset\s+insurance/i },
  { group: "Contents / electronics insurance", re: /inboedel|contents\s+insurance|electronica\s*verzeker|home\s+contents|elektronik\s*versicherung|hausrat/i },
  { group: "AI assistants", re: /chat\s*gpt|openai|claude|anthropic|copilot|gemini|perplexity|midjourney|cursor/i },
  { group: "Cloud storage", re: /dropbox|icloud|google\s+(?:one|drive)|onedrive|box\.com|pcloud/i },
  { group: "Video streaming", re: /netflix|disney\+?|prime\s+video|videoland|hbo|max\b|apple\s*tv/i },
];

/** The same kind of cover or tool on bills from different vendors. A prompt to check, never a finding. Device cover and contents insurance are treated as one overlap. */
export function overlappingCoverage(invoices: Invoice[]): Overlap[] {
  const live = invoices.filter((i) => !i.isCredit && !isSimulated(i));
  const latest = live.map((i) => i.date).sort().pop();
  const end = latest ? parseISO(latest) : null;
  const byGroup = new Map<string, Overlap["lines"]>();
  for (const i of live) {
    const d = parseISO(i.date);
    if (end && d && daysBetween(d, end) > 365) continue;
    for (const l of i.lineItems) for (const g of GROUPS) {
      if (!g.re.test(l.description)) continue;
      const key = g.group === "Device cover" || g.group === "Contents / electronics insurance" ? "Device cover and contents insurance" : g.group;
      byGroup.set(key, [...(byGroup.get(key) ?? []), { vendor: i.vendorName, description: l.description, invoiceId: i.id }]);
    }
  }
  const out: Overlap[] = [];
  for (const [group, lines] of byGroup) {
    const vendors = [...new Map(lines.map((l) => [normalizeVendor(l.vendor), l.vendor])).values()];
    if (vendors.length < 2) continue;
    out.push({ group, vendors, lines, sentence: `${group}: you pay ${vendors.join(" and ")} for something that may overlap. Check whether you need both.` });
  }
  return out.sort((a, b) => b.vendors.length - a.vendors.length);
}

/* ---------- 5. Spend timeline and recovery funnel (one currency at a time) ---------- */

export interface MonthPoint { month: string; total: number; invoiceIds: string[]; flaggedIds: string[]; flagged: boolean }
export interface SpendSeries { currency: Currency; months: MonthPoint[] }

/** Monthly spend per currency: currencies are never added together. A month is flagged when one of its bills has an open or confirmed finding. */
export function monthlySpend(invoices: Invoice[], findingsByInvoice: Record<string, AuditFinding[]> = {}, decisions: Record<string, string> = {}, credits: AppState["credits"] = []): SpendSeries[] {
  const by = new Map<Currency, Map<string, MonthPoint>>();
  const real = invoices.filter((i) => !i.isCredit && !isSimulated(i) && parseISO(i.date) !== null);
  const flaggedBy = new Set(real.filter((i) => (findingsByInvoice[i.id] ?? []).some((f) => !f.informational && decisions[f.id] !== "dismissed")).map((i) => i.id));
  const credited = creditedByInvoice({ invoices, credits });
  // A re-sent copy is the same bill and a credited amount was not spent: the same rules as the Home trend.
  for (const { invoice: i, flagged, ids } of dedupeCopies(real, flaggedBy)) {
    const month = i.date.slice(0, 7);
    const cm = by.get(i.currency) ?? new Map<string, MonthPoint>();
    const p = cm.get(month) ?? { month, total: 0, invoiceIds: [], flaggedIds: [], flagged: false };
    p.total = Number(D(p.total).plus(D(i.total)).minus(creditedForCopies(credited, ids, i.total)).toFixed(2));
    p.invoiceIds.push(i.id);
    if (flagged) { p.flagged = true; p.flaggedIds.push(i.id); }
    cm.set(month, p); by.set(i.currency, cm);
  }
  return [...by.entries()].map(([currency, m]) => ({ currency, months: [...m.values()].sort((a, b) => a.month.localeCompare(b.month)) }))
    .sort((a, b) => b.months.length - a.months.length);
}

/** Every calendar month from the first to the last, so gaps are visible. */
export function fillMonths(months: MonthPoint[]): MonthPoint[] {
  if (!months.length) return [];
  const have = new Map(months.map((m) => [m.month, m]));
  const out: MonthPoint[] = [];
  const last = months[months.length - 1].month;
  for (let [y, m] = months[0].month.split("-").map(Number); out.length < 1200; m === 12 ? (y++, m = 1) : m++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    out.push(have.get(key) ?? { month: key, total: 0, invoiceIds: [], flaggedIds: [], flagged: false });
    if (key >= last) break;
  }
  return out;
}

export interface FunnelStats {
  currency: Currency; flagged: number; disputed: number; recovered: number;
  disputeRate: number; winRate: number;
  claimed: string; recoveredAmount: string; spendAudited: string; roi: number | null;
  daysToRefund: { vendor: string; days: number; cases: number }[];
}

/** Flagged → disputed → recovered, per currency. "Recovered" only counts money the person says arrived or was applied. */
export function recoveryFunnel(records: RecoveryRecord[], invoices: Invoice[]): FunnelStats[] {
  const currencies = [...new Set(records.map((r) => r.currency))];
  return currencies.map((currency) => {
    const rs = records.filter((r) => r.currency === currency && r.status !== "dismissed");
    const reached = (r: RecoveryRecord) => r.status !== "flagged";
    const flagged = rs.length, disputed = rs.filter(reached).length;
    const won = rs.filter((r) => caseFigures(r).resolved.gt(0));
    const claimed = rs.reduce((t, r) => t.plus(D(r.amount)), D(0));
    const back = won.reduce((t, r) => t.plus(caseFigures(r).resolved), D(0));
    const spend = invoices.filter((i) => i.currency === currency && !i.isCredit && !isSimulated(i)).reduce((t, i) => t.plus(D(i.total)), D(0));
    const per = new Map<string, number[]>();
    for (const r of won) {
      const days = cycleDays(r, today()); // from the recorded dates, so a later note does not lengthen it
      if (days !== null) per.set(r.vendorName, [...(per.get(r.vendorName) ?? []), days]);
    }
    return {
      currency, flagged, disputed, recovered: won.length,
      disputeRate: flagged ? disputed / flagged : 0, winRate: disputed ? won.length / disputed : 0,
      claimed: str2(claimed), recoveredAmount: str2(back), spendAudited: str2(spend),
      roi: spend.gt(0) && back.gt(0) ? Number(back.div(spend).toFixed(4)) : null,
      daysToRefund: [...per.entries()].map(([vendor, d]) => ({ vendor, days: Math.round(d.reduce((x, y) => x + y, 0) / d.length), cases: d.length })).sort((x, y) => x.days - y.days),
    };
  }).sort((a, b) => b.flagged - a.flagged);
}
