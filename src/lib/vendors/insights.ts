import { netOf } from "../audit/history";
import { D, Decimal, round2, sum } from "../audit/money";
import { normalizeDescription, parseISO } from "../audit/normalize";
import type { AppState, AuditFinding, Currency, Invoice, RecoveryRecord } from "../types";
import { isOpen, today, type Audits, type VendorStats } from "../data/selectors";

/**
 * Vendor-page analytics. Everything here is derived from invoices already in the store.
 *
 * "Typical" = the average invoice total of every EARLIER invoice from the vendor in the latest invoice's
 * currency (re-sent copies counted once). It is deliberately the same number shown in the list, so the
 * Change column can be checked by hand: (latest − typical) ÷ typical.
 */

export type ComponentKind = "rate" | "volume" | "mismatch" | "fees" | "taxRate" | "other";

export interface ChangeComponent {
  kind: ComponentKind;
  label: string;
  /** Signed amount in the vendor's primary currency, tax included. */
  amount: Decimal;
  detail: string;
}

export interface Verdict {
  tone: "ok" | "warn" | "neutral";
  headline: string;
  body: string;
}

export interface VendorInsight {
  stat: VendorStats;
  currency: Currency;
  /** Invoices in `currency`, oldest first, re-sends removed. */
  series: Invoice[];
  otherCurrencies: Currency[];
  latest: Invoice | null;
  typical: Decimal | null;
  previous: Decimal | null;
  priorCount: number;
  pctVsTypical: number | null;
  pctVsPrevious: number | null;
  /** Percent above which this vendor's change counts as a price increase (wider for usage-based billing). */
  limit: number;
  components: ChangeComponent[];
  verdict: Verdict | null;
  nextDue: { invoice: Invoice; overdue: boolean } | null;
  openFindings: AuditFinding[];
  /** Most important open finding (likely errors first, then largest amount at risk). */
  topFinding: AuditFinding | null;
  openRecovery: RecoveryRecord[];
  attention: "Needs review" | "Price increase" | "Building baseline" | "Stable" | "Paused";
}

const OPEN_RECOVERY = new Set(["flagged", "disputed", "vendor_responded"]);
const EPS = new Decimal("0.005");

const statedItems = (i: Invoice) => sum(i.lineItems.filter((l) => l.kind === "item").map((l) => D(l.total))).minus(D(i.discounts));
const feeSum = (i: Invoice) => sum(i.lineItems.filter((l) => l.kind === "fee").map((l) => D(l.total)));
const mean = (xs: Decimal[]) => (xs.length ? sum(xs).div(xs.length) : D(0));

function decompose(latest: Invoice, prior: Invoice[], variable: boolean): ChangeComponent[] {
  const avg = (f: (i: Invoice) => Decimal) => mean(prior.map(f));
  const computedNet = (i: Invoice) => netOf(i);

  // Unit-price effect: for each item line that also appeared before, (price now − usual price) × quantity now.
  let rate = D(0);
  const rateLines: string[] = [];
  for (const line of latest.lineItems.filter((l) => l.kind === "item")) {
    const key = normalizeDescription(line.description);
    const before = prior.flatMap((p) => p.lineItems.filter((l) => l.kind === "item" && normalizeDescription(l.description) === key));
    if (!before.length) continue;
    const usual = mean(before.map((l) => D(l.unitPrice)));
    const eff = D(line.unitPrice).minus(usual).times(D(line.quantity));
    if (eff.abs().gte(EPS)) { rate = rate.plus(eff); rateLines.push(`${line.description}: ${D(line.unitPrice).toFixed(2)} vs usual ${usual.toDecimalPlaces(2).toFixed(2)}`); }
  }

  const dNet = computedNet(latest).minus(avg(computedNet));
  const volume = dNet.minus(rate);
  const mismatch = statedItems(latest).minus(computedNet(latest)).minus(avg((i) => statedItems(i).minus(computedNet(i))));
  const fees = feeSum(latest).minus(avg(feeSum));

  const base = (i: Invoice) => statedItems(i).plus(feeSum(i));
  const r1 = base(latest).isZero() ? D(0) : D(latest.taxAmount).div(base(latest));
  const gross = (x: Decimal) => x.times(D(1).plus(r1));
  const dBase = base(latest).minus(avg(base));
  const taxRate = D(latest.taxAmount).minus(avg((i) => D(i.taxAmount))).minus(r1.times(dBase));
  const unreconciled = (i: Invoice) => D(i.total).minus(base(i)).minus(D(i.taxAmount));
  const other = unreconciled(latest).minus(avg(unreconciled));

  const priorRates = prior.map((i) => (base(i).isZero() ? 0 : D(i.taxAmount).div(base(i)).times(100).toDecimalPlaces(1).toNumber()));
  const usualTax = priorRates.length ? priorRates.reduce((a, b) => a + b, 0) / priorRates.length : 0;
  const latestTax = r1.times(100).toDecimalPlaces(1).toNumber();

  const all: ChangeComponent[] = [
    { kind: "rate", label: "Unit price", amount: gross(rate), detail: rateLines.join(" · ") || "Price per unit vs earlier invoices." },
    { kind: "volume", label: variable ? "Usage or quantity" : "Quantity or items", amount: gross(volume), detail: "More or fewer units, or lines that weren't on earlier invoices." },
    { kind: "mismatch", label: "Line total ≠ qty × price", amount: gross(mismatch), detail: "A printed line total differs from quantity × unit price." },
    { kind: "fees", label: "Fees", amount: gross(fees), detail: "Fee lines that are new or higher than usual." },
    { kind: "taxRate", label: "Tax rate", amount: taxRate, detail: `Effective tax ${latestTax}% vs ${usualTax.toFixed(1)}% on earlier invoices.` },
    { kind: "other", label: "Unreconciled", amount: other, detail: "Part of the stated total that none of the invoice lines explain." },
  ];
  return all.filter((c) => c.amount.abs().gte(EPS)).map((c) => ({ ...c, amount: round2(c.amount) }));
}

function verdictFor(i: { pct: number | null; limit: number; components: ChangeComponent[]; variable: boolean; typical: Decimal | null; cur: Currency; priorCount: number }): Verdict | null {
  const { pct, limit, components, variable, priorCount } = i;
  if (pct === null || priorCount < 1) return null;
  if (Math.abs(pct) < 1) return { tone: "ok", headline: "In line with usual", body: "The latest invoice is within 1% of this vendor's typical total." };
  const top = [...components].sort((a, b) => b.amount.abs().comparedTo(a.amount.abs()))[0];
  const up = pct > 0;
  const lead = top?.kind;
  const body =
    lead === "rate" ? "The unit price is different from earlier invoices. That fits a rate change — check whether you were notified or agreed to it. It isn't an error unless it breaks your agreement."
    : lead === "volume" ? (variable ? "Driven by usage or quantity, not by a different unit price. Normal for usage-based billing." : "Driven by quantity or new items, not by a different unit price. Check the plan or seat count is what you expect.")
    : lead === "mismatch" ? "Mainly a printed line total that does not equal quantity × unit price. This is a detected anomaly to verify, not a confirmed error."
    : lead === "fees" ? "Mainly a new or higher fee. The fee may be allowed by your agreement — worth asking what it covers."
    : lead === "taxRate" ? "Mainly a different tax rate than earlier invoices. Check the VAT treatment on the invoice."
    : "Part of the total isn't explained by the invoice lines.";
  const words = up ? (pct >= limit ? "higher than usual" : "slightly higher than usual") : "lower than usual";
  return { tone: up && pct >= limit ? "warn" : "neutral", headline: `${Math.abs(pct).toFixed(1)}% ${words}`, body };
}

export function buildInsights(state: AppState, audits: Audits, stats: VendorStats[]): VendorInsight[] {
  const now = today();
  return stats.map((stat) => {
    const { vendor } = stat;
    const variable = vendor.billing === "variable";
    const limit = variable ? 15 : 5;
    const latestAny = stat.latest;
    const currency = latestAny?.currency ?? state.settings.currency;
    const series = stat.unique.filter((i) => i.currency === currency);
    const otherCurrencies = [...new Set(stat.unique.map((i) => i.currency).filter((c) => c !== currency))];
    const latest = series[series.length - 1] ?? null;
    const prior = series.slice(0, -1);
    const typical = prior.length ? mean(prior.map((i) => D(i.total))) : null;
    const previous = prior.length ? D(prior[prior.length - 1].total) : null;
    const pctOf = (ref: Decimal | null) => (latest && ref && !ref.isZero() ? D(latest.total).minus(ref).div(ref).times(100).toDecimalPlaces(1).toNumber() : null);
    const pctVsTypical = pctOf(typical);
    const components = latest && prior.length ? decompose(latest, prior, variable) : [];
    const open = stat.openFindings;
    const topFinding = [...open].sort((a, b) => (a.classification === b.classification ? 0 : a.classification === "LIKELY_ERROR" ? -1 : 1) || D(b.amountAtRisk).comparedTo(D(a.amountAtRisk)))[0] ?? null;
    const unpaid = stat.unique.filter((i) => i.paymentStatus !== "paid").sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const due = unpaid[0] ?? null;
    const openRecovery = state.recovery.filter((r) => r.vendorId === vendor.id && OPEN_RECOVERY.has(r.status));
    const attention: VendorInsight["attention"] = !vendor.monitoring.enabled ? "Paused"
      : open.length ? "Needs review"
      : pctVsTypical !== null && pctVsTypical >= limit ? "Price increase"
      : series.length < 3 ? "Building baseline" : "Stable";
    return {
      stat, currency, series, otherCurrencies, latest, typical, previous, priorCount: prior.length, pctVsTypical, pctVsPrevious: pctOf(previous), limit,
      components, verdict: verdictFor({ pct: pctVsTypical, limit, components, variable, typical, cur: currency, priorCount: prior.length }),
      nextDue: due ? { invoice: due, overdue: due.paymentStatus === "overdue" || (parseISO(due.dueDate) !== null && due.dueDate < now) } : null,
      openFindings: open, topFinding, openRecovery, attention,
    };
  });
}

export const fmtPct = (p: number | null) => (p === null ? "—" : `${p > 0 ? "+" : ""}${p.toFixed(1)}%`);

/** Open recovery totals per currency — never summed across currencies. */
export function recoveryTotals(recs: RecoveryRecord[]): { currency: Currency; amount: Decimal }[] {
  const m = new Map<Currency, Decimal>();
  for (const r of recs) m.set(r.currency, (m.get(r.currency) ?? D(0)).plus(D(r.amount)));
  return [...m].map(([currency, amount]) => ({ currency, amount }));
}

export { isOpen };
