import { benchmark, cardFor, ownRateEvidence, ownRateLines, pushbackLines, type RateCard } from "./audit/rateCards";
import { forecastVendorSpend } from "./audit/forecasting";
import { analyzeVendorForensics } from "./audit/forensics";
import { D, formatMoney, str2 } from "./audit/money";
import { isDuplicateCopy } from "./audit/history";
import { daysBetween, parseISO } from "./audit/normalize";
import { normalizeDescription } from "./audit/normalize";
import type { Invoice, RecoveryRecord, Vendor } from "./types";

/** Concrete facts from this vendor's own bills and cases, most useful first. Nothing generic. */
function historyPoints(vendor: Vendor, valid: Invoice[], records: RecoveryRecord[], currency: string): string[] {
  const out: string[] = [];
  const seen = new Map<string, { name: string; first: string; last: string; from: string; to: string }>();
  for (const inv of valid) for (const l of inv.lineItems) {
    const k = normalizeDescription(l.description);
    const old = seen.get(k);
    if (!old) seen.set(k, { name: l.description, first: l.unitPrice, last: l.unitPrice, from: inv.date, to: inv.date });
    else { old.last = l.unitPrice; old.to = inv.date; }
  }
  const rises = [...seen.values()].filter((x) => x.from !== x.to && D(x.first).gt(0) && D(x.last).gt(D(x.first)))
    .sort((a, b) => D(b.last).div(D(b.first)).comparedTo(D(a.last).div(D(a.first))));
  for (const r of rises.slice(0, 2)) out.push(`"${r.name}" went from ${formatMoney(r.first, currency)} (${r.from}) to ${formatMoney(r.last, currency)} (${r.to}) per unit. Ask what changed.`);
  const repeats = valid.filter((i) => new Set(i.lineItems.map((l) => normalizeDescription(l.description))).size < i.lineItems.length);
  if (repeats.length) out.push(`${repeats.length} bill(s) list the same line more than once (${repeats.slice(-3).map((i) => i.number || i.date).join(", ")}). Ask for these to be explained.`);
  const cases = records.filter((r) => r.vendorId === vendor.id && r.currency === currency && r.status !== "dismissed");
  if (cases.length) out.push(`${cases.length} earlier dispute(s) totalling ${formatMoney(str2(cases.reduce((a, r) => a.plus(D(r.amount)), D(0))), currency)}, latest: "${cases[0].title}".`);
  return out;
}

export interface NegotiationPlaybook {
  /** Null until there are at least two invoices, four weeks or more apart. */
  annualizedSpend: string | null;
  annualizedBasis: string | null;
  onTimeRatePct: number;
  /** Bills in the profile currency, and how many are marked paid. Below 2 bills there is nothing to compare. */
  billCount: number;
  settledCount: number;
  priceCreepPct: number;
  forensicLabel: string;
  volatilityPct: number;
  daysToNoticeDeadline: number | null;
  leverageScore: "Strong" | "Moderate" | "Low";
  talkingPoints: string[];
}

export function buildNegotiationPlaybook(vendor: Vendor, invoices: Invoice[], todayIso: string, records: RecoveryRecord[] = [], cards: RateCard[] = []): NegotiationPlaybook | null {
  const all = invoices
    .filter((i) => i.vendorId === vendor.id && !i.isCredit && i.extraction !== "mock")
    .sort((a, b) => (parseISO(a.date) ?? 0) - (parseISO(b.date) ?? 0));
  if (all.length === 0) return null;

  // Overbill never converts currencies, so every figure here uses only the invoices in the vendor's latest currency.
  const currency = all[all.length - 1].currency;
  const valid = all.filter((i) => i.currency === currency).reduce<Invoice[]>((out, i) => (out.some((o) => isDuplicateCopy(o, i)) ? out : [...out, i]), []); // a re-sent copy counts once
  const totalSpend = valid.reduce((acc, i) => acc.plus(D(i.total)), D(0));
  const firstMs = parseISO(valid[0].date);
  const lastMs = parseISO(valid[valid.length - 1].date);
  const gapDays = firstMs !== null && lastMs !== null ? daysBetween(firstMs, lastMs) : 0;
  const canProject = valid.length >= 2 && gapDays >= 28;
  // The span includes one more billing month, so two monthly bills count as about two months.
  const spanDays = gapDays + 30;
  const annualized = canProject ? totalSpend.times(365).div(spanDays) : D(0);
  const basis = canProject ? `${formatMoney(str2(totalSpend), currency)} over ${spanDays} days × 365, from ${valid.length} invoices. ${valid.length < 6 ? "Low" : "Moderate"} confidence.` : null;

  const settled = valid.filter((i) => i.paymentStatus === "paid");
  const onTimeRatePct = valid.length > 0 ? Math.round((settled.length / valid.length) * 100) : 0;

  const firstNet = D(valid[0].subtotal).minus(D(valid[0].discounts));
  const latestNet = D(valid[valid.length - 1].subtotal).minus(D(valid[valid.length - 1].discounts));
  const priceCreepPct =
    valid.length >= 2 && firstNet.gt(0)
      ? Number(latestNet.minus(firstNet).div(firstNet).times(100).toFixed(1))
      : 0;

  const forensics = analyzeVendorForensics(valid);
  const forecast = forecastVendorSpend(valid);

  let daysToNoticeDeadline: number | null = null;
  const todayMs = parseISO(todayIso);
  const renewalMs = vendor.contract?.renewalDate ? parseISO(vendor.contract.renewalDate) : null;
  const noticeDays = vendor.contract?.noticeDays;
  // Without a notice period the user entered there is no deadline to report: assuming 30 days would invent one.
  if (todayMs !== null && renewalMs !== null && noticeDays !== undefined) {
    const deadlineMs = renewalMs - noticeDays * 86_400_000;
    daysToNoticeDeadline = daysBetween(todayMs, deadlineMs);
  }

  const talkingPoints: string[] = historyPoints(vendor, valid, records, currency);
  if (annualized.gte(1000)) {
    talkingPoints.push(`Projected annual spend is ~${formatMoney(str2(annualized), currency)} across ${valid.length} invoice(s). Use your annual volume to request a 5–10% loyalty discount or rate freeze.`);
  }
  if (onTimeRatePct >= 80 && valid.length >= 2) {
    talkingPoints.push(`${onTimeRatePct}% of recorded bills are settled. Highlight your reliable payment track record when requesting better payment terms or fee waivers.`);
  }
  if (priceCreepPct >= 8) {
    talkingPoints.push(`Net charges have risen +${priceCreepPct}% since your first recorded bill. Ask to benchmark your rate against current new-customer pricing.`);
  }
  if (daysToNoticeDeadline !== null && daysToNoticeDeadline >= 0 && daysToNoticeDeadline <= 45) {
    talkingPoints.push(`Your cancellation notice window closes in ${daysToNoticeDeadline} day(s). Start renewal talks now while you still have full leverage to switch.`);
  }
  if (forecast) {
    talkingPoints.push(`OLS econometric forecast: next bill expected around ${formatMoney(forecast.projectedNext, currency)} (95% CI: ${formatMoney(forecast.ci95Low, currency)}–${formatMoney(forecast.ci95High, currency)}), projecting ${formatMoney(forecast.projectedAnnualBurn, currency)} over the next 12 bills.`);
  }
  if (valid.length >= 2 && forensics.anomalyLabel !== "Consistent") {
    talkingPoints.push(`Billing variance is elevated (${forensics.volatilityPct}% volatility). Request an itemized rate card or fixed monthly cap.`);
  }
  // A rate card turns "ask for a discount" into a number: percentages from the card, applied to this vendor's own annualised spend.
  const card = cardFor(vendor.name, vendor.category, cards);
  talkingPoints.push(...ownRateLines(ownRateEvidence(valid, vendor.id), currency)); // your own earlier prices beat any table
  if (card && canProject) talkingPoints.push(...pushbackLines(benchmark(card, Math.round(annualized.times(100).toNumber())), currency));
  if (talkingPoints.length === 0) {
    talkingPoints.push(valid.length < 2 ? "Only one bill so far, so there is nothing to compare it with. Add the next one to see changes." : `Pricing and billing cadence are steady across ${valid.length} bills. Keep monitoring for silent promo rollovers or unbundled fees.`);
  }

  const strong = (annualized.gte(1500) && onTimeRatePct >= 75) || (daysToNoticeDeadline !== null && daysToNoticeDeadline >= 0 && daysToNoticeDeadline <= 45);
  const moderate = valid.length >= 2 || annualized.gte(500);

  return {
    annualizedSpend: canProject ? formatMoney(str2(annualized), currency) : null,
    annualizedBasis: basis,
    onTimeRatePct,
    billCount: valid.length,
    settledCount: settled.length,
    priceCreepPct,
    forensicLabel: forensics.anomalyLabel,
    volatilityPct: forensics.volatilityPct,
    daysToNoticeDeadline,
    leverageScore: strong ? "Strong" : moderate ? "Moderate" : "Low",
    talkingPoints,
  };
}
