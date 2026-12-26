import { D, Decimal, formatMoney, isValidDecimal, str2 } from "./audit/money";
import { daysBetween, normalizeDescription, normalizeVendor, parseISO } from "./audit/normalize";
import { isSimulated } from "./evidence";
import { caseFigures } from "./recovery";
import { creditedByInvoice, creditedForCopies } from "./credits";
import { dedupeCopies } from "./data/selectors";
import type { AppState, AuditFinding, Currency, Invoice, RecoveryRecord } from "./types";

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
  const priorDate = parseISO(prior.date), currentDate = parseISO(current.date);
  if (prior.vendorId !== current.vendorId || prior.currency !== current.currency || priorDate === null || currentDate === null || currentDate <= priorDate || !isValidDecimal(prior.total) || !isValidDecimal(current.total)) return null;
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

const ordered = (invs: Invoice[]) => invs.filter((i) => !i.isCredit && !isSimulated(i) && !i.voided && parseISO(i.date) !== null).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);

/** Compares the totals of the last 3 monthly bills with the 3 before them. This is a bill-total trend, not a unit-price finding; annual impact is a conditional ×12 estimate. Needs 6 comparable bills of one vendor and currency. */
export function annualizedCreep(invoices: Invoice[]): CreepImpact | null {
  const list = dedupeCopies(ordered(invoices)).map(({ invoice }) => invoice);
  if (list.length < 6) return null;
  const currency = list[0].currency;
  const vendorId = list[0].vendorId;
  if (list.some((i) => i.vendorId !== vendorId || i.currency !== currency || !isValidDecimal(i.total) || D(i.total).lt(0))) return null;
  // Annualizing a bill-to-bill change assumes monthly billing. Decline to extrapolate
  // when the dates do not support that assumption.
  // Only the six bills being averaged matter; older gaps do not.
  const dates = list.slice(-6).map((i) => parseISO(i.date)!);
  const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i], d));
  if (gaps.some((d) => d < 24 || d > 38)) return null;
  const mean = (xs: Invoice[]) => xs.reduce((t, i) => t.plus(D(i.total)), D(0)).div(xs.length);
  const recent = mean(list.slice(-3)), before = mean(list.slice(-6, -3));
  const delta = recent.minus(before);
  if (before.lte(0) || delta.div(before).lt("0.03")) return null;
  const monthly = cents(delta), annual = cents(delta.times(12));
  return { monthlyDelta: monthly.toFixed(2), annual: annual.toFixed(2), currency,
    sentence: `Your latest 3 monthly bill totals averaged ${formatMoney(recent, currency)}, up ${formatMoney(monthly, currency)} from the 3 before. This may reflect usage or fees, not just a price rise. If the difference continues, it would add about ${formatMoney(annual, currency)} over 12 months.` };
}

export interface ForecastPoint { step: number; mean: number; lo80: number; hi80: number; lo95: number; hi95: number }

/** Holt linear-trend smoothing; the bands come from the one-step-ahead errors and widen with the square root of the horizon. Needs 6 months. */
export function forecastWithBands(series: number[], horizon = 6): ForecastPoint[] | null {
  if (series.length < 6 || series.some((x) => !Number.isFinite(x) || x < 0) || !Number.isInteger(horizon) || horizon < 1 || horizon > 24) return null;
  const alpha = 0.5, beta = 0.3;
  let level = series[0], trend = 0;
  const errors: number[] = [];
  for (let t = 1; t < series.length; t++) {
    const pred = level + trend;
    // Ignore the first warm-up residual; the initial level/trend are not fitted yet.
    if (t > 1) errors.push(series[t] - pred);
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

/** The next `horizon` months from today. The month still running is left out of the fit (its bills are not all in), and months between the last one with bills and today are skipped over rather than listed as "next". */
export function forecastFromMonths(months: MonthPoint[], today: string, horizon = 6): { points: ForecastPoint[] | null; through: string | null; months: number; stale: boolean } {
  const now = today.slice(0, 7), past = fillMonths(months.filter((m) => m.month < now));
  const through = past.at(-1)?.month ?? null;
  if (!through) return { points: null, through, months: 0, stale: false };
  const index = (k: string) => Number(k.slice(0, 4)) * 12 + Number(k.slice(5, 7));
  const gap = index(now) - index(through) - 1; // finished months with no bill after the last one
  const stale = gap + horizon > 24;
  const all = stale ? null : forecastWithBands(past.map((m) => m.total), gap + horizon);
  return { points: all?.slice(gap) ?? null, through, months: past.length, stale };
}

/* ---------- 3. Overlapping coverage across vendors ---------- */

export interface Overlap { group: string; vendors: string[]; lines: { vendor: string; description: string; invoiceId: string }[]; sentence: string }

const GROUPS: { group: string; re: RegExp }[] = [
  { group: "Device cover", re: /toestelverzeker|device\s+(?:protection|insurance|cover)|phone\s+insurance|gadget\s+(?:cover|insurance)|apple\s*care|handset\s+insurance/i },
  { group: "Contents / electronics insurance", re: /inboedel|contents\s+insurance|electronica\s*verzeker|home\s+contents|elektronik\s*versicherung|hausrat/i },
  { group: "AI assistants", re: /chat\s*gpt|openai|claude|anthropic|copilot|gemini|perplexity|midjourney|cursor/i },
  { group: "Cloud storage", re: /dropbox|icloud|google\s+(?:one|drive)|onedrive|box\.com|pcloud/i },
  { group: "Video streaming", re: /netflix|disney\+?|prime\s+video|videoland|\bhbo|\bmax\s+(?:subscription|abonnement|standard|premium)|apple\s*tv/i },
];

/** The same kind of cover or tool on bills from different vendors. A prompt to check, never a finding. Device cover and contents insurance are treated as one overlap. */
export function overlappingCoverage(invoices: Invoice[]): Overlap[] {
  const live = invoices.filter((i) => !i.isCredit && !isSimulated(i) && !i.voided);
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

/* ---------- 4. Spend timeline and recovery funnel (one currency at a time) ---------- */

export interface MonthPoint { month: string; total: number; invoiceIds: string[]; flaggedIds: string[]; flagged: boolean }
export interface SpendSeries { currency: Currency; months: MonthPoint[] }

/** Monthly spend per currency: currencies are never added together. A month is flagged when one of its bills has an open or confirmed finding. */
export function monthlySpend(invoices: Invoice[], findingsByInvoice: Record<string, AuditFinding[]> = {}, decisions: Record<string, string> = {}, credits: AppState["credits"] = []): SpendSeries[] {
  const by = new Map<Currency, Map<string, MonthPoint>>();
  const real = invoices.filter((i) => !i.isCredit && !isSimulated(i) && !i.voided && parseISO(i.date) !== null);
  const flaggedBy = new Set(real.filter((i) => (findingsByInvoice[i.id] ?? []).some((f) => {
    const decision = decisions[f.id];
    return !f.informational && (decision === undefined || decision === "open" || decision === "confirmed");
  })).map((i) => i.id));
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
  disputeRate: number; recoveryRate: number;
  claimed: string; recoveredAmount: string;
  daysToRefund: { vendor: string; days: number; cases: number }[];
}

/** Flagged → disputed → recovered, per currency. "Recovered" only counts money the person says arrived or was applied. */
export function recoveryFunnel(records: RecoveryRecord[]): FunnelStats[] {
  const currencies = [...new Set(records.map((r) => r.currency))];
  return currencies.map((currency) => {
    const rs = records.filter((r) => r.currency === currency && r.status !== "dismissed");
    const reached = (r: RecoveryRecord) => r.status !== "flagged";
    const flagged = rs.length, disputed = rs.filter(reached).length;
    const recovered = rs.filter((r) => caseFigures(r).resolved.gt(0));
    const claimed = rs.reduce((t, r) => t.plus(D(r.amount)), D(0));
    const back = recovered.reduce((t, r) => t.plus(caseFigures(r).resolved), D(0));
    const per = new Map<string, number[]>();
    for (const r of recovered) {
      const start = parseISO(r.createdAt);
      const dates = (r.events ?? []).filter((e) => (e.kind === "applied" || e.kind === "received") && e.date).map((e) => parseISO(e.date!)).filter((d): d is NonNullable<typeof d> => d !== null);
      // A date before the case was opened is a typo; use the earliest one that is not.
      const end = start === null ? undefined : dates.filter((d) => d >= start).sort((a, b) => a - b)[0];
      if (start !== null && end !== undefined) per.set(r.vendorName, [...(per.get(r.vendorName) ?? []), daysBetween(start, end)]);
    }
    return {
      currency, flagged, disputed, recovered: recovered.length,
      disputeRate: flagged ? disputed / flagged : 0, recoveryRate: disputed ? recovered.filter(reached).length / disputed : 0,
      claimed: str2(claimed), recoveredAmount: str2(back),
      daysToRefund: [...per.entries()].map(([vendor, d]) => ({ vendor, days: Math.round(d.reduce((x, y) => x + y, 0) / d.length), cases: d.length })).sort((x, y) => x.days - y.days),
    };
  }).sort((a, b) => b.flagged - a.flagged);
}
