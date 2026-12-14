import { D, Decimal } from "../money";
import { finding, fromCents, toCents, type DomainFinding } from "./types";

/** Marginal price band: `rate` applies to units above the previous band up to `upTo` (the last band has no `upTo`). */
export interface Tier { upTo?: string; rate: string }
export interface TouBand { name: string; units: string; rate: string }

export interface UtilityBill {
  meterStart?: string;
  meterEnd?: string;
  billedUnits: string;
  /** The supplier estimated the reading instead of reading the meter. */
  estimated?: boolean;
  tiers?: Tier[];
  touBands?: TouBand[];
  flatRate?: string;
  /** Energy charge as billed (before standing charge and tax). */
  billedEnergy?: string;
  periodDays?: number;
  standingRate?: string;
  billedStanding?: string;
}

/** Cost of `units` under marginal bands. Units above the last stated `upTo` are charged at the last band's rate. */
export function tierCost(units: Decimal.Value, tiers: Tier[]): Decimal {
  let left = D(units), floor = D(0), cost = D(0);
  for (const t of tiers) {
    if (left.lte(0)) break;
    const width = t.upTo === undefined ? left : Decimal.min(left, D(t.upTo).minus(floor));
    if (width.lte(0)) { floor = t.upTo === undefined ? floor : D(t.upTo); continue; }
    cost = cost.plus(width.times(D(t.rate)));
    left = left.minus(width);
    if (t.upTo !== undefined) floor = D(t.upTo);
  }
  if (left.gt(0) && tiers.length) cost = cost.plus(left.times(D(tiers[tiers.length - 1].rate)));
  return cost;
}

export const touCost = (bands: TouBand[]): Decimal => bands.reduce((a, b) => a.plus(D(b.units).times(D(b.rate))), D(0));

/** What the supplier's price should be for this bill's units, or null when no tariff was given. */
export function expectedEnergy(b: UtilityBill): Decimal | null {
  if (b.touBands?.length) return touCost(b.touBands);
  if (b.tiers?.length) return tierCost(b.billedUnits, b.tiers);
  if (b.flatRate !== undefined) return D(b.billedUnits).times(D(b.flatRate));
  return null;
}

/** Price of the last unit, used to value units that were billed but never used. */
function marginal(b: UtilityBill, units: Decimal.Value): Decimal {
  if (b.tiers?.length) return tierCost(D(units).plus(1), b.tiers).minus(tierCost(units, b.tiers));
  if (b.touBands?.length) { const u = b.touBands.reduce((a, x) => a.plus(D(x.units)), D(0)); return u.gt(0) ? touCost(b.touBands).div(u) : D(0); }
  return D(b.flatRate ?? 0);
}

/** Meter reading arithmetic: end - start must equal the billed units. */
export function checkMeter(b: UtilityBill): DomainFinding[] {
  if (b.meterStart === undefined || b.meterEnd === undefined) return [];
  const used = D(b.meterEnd).minus(D(b.meterStart)), billed = D(b.billedUnits);
  if (used.lt(0)) return [finding({ id: "util-meter-backwards", domain: "utility", code: "meter-backwards", severity: "medium", title: "Meter reading goes backwards", detail: `The end reading ${b.meterEnd} is lower than the start reading ${b.meterStart}. That is a misread, a meter swap or a rollover; ask for the reading evidence.`, expected: "end ≥ start", actual: `${b.meterEnd} < ${b.meterStart}` })];
  if (used.eq(billed)) return [];
  const extra = billed.minus(used);
  const price = (u: Decimal.Value) => (b.tiers?.length ? tierCost(u, b.tiers) : b.flatRate !== undefined ? D(u).times(D(b.flatRate)) : null);
  const atRiskCents = extra.gt(0) ? toCents(price(billed) && price(used) ? price(billed)!.minus(price(used)!) : extra.times(marginal(b, used))) : 0;
  return [finding({ id: "util-meter-units", domain: "utility", code: "meter-units", severity: extra.gt(0) ? "high" : "low", title: extra.gt(0) ? `Billed for ${extra.toString()} more units than the meter shows` : `Billed for ${extra.abs().toString()} fewer units than the meter shows`, detail: `Meter ${b.meterStart} → ${b.meterEnd} is ${used.toString()} units, but the bill charges ${billed.toString()}.${extra.lt(0) ? " Under-billing usually returns as a catch-up charge later." : ""}`, expected: `${used.toString()} units`, actual: `${billed.toString()} units`, atRiskCents })];
}

/** Recompute the energy charge from the tariff (flat, tiered or time-of-use) and compare it with what was billed. */
export function checkTariff(b: UtilityBill): DomainFinding[] {
  const out: DomainFinding[] = [];
  if (b.touBands?.length) {
    const sum = b.touBands.reduce((a, x) => a.plus(D(x.units)), D(0));
    if (!sum.eq(D(b.billedUnits))) out.push(finding({ id: "util-tou-units", domain: "utility", code: "tou-units", severity: "medium", title: "Time-of-use bands do not add up to the billed units", detail: `Peak/off-peak bands total ${sum.toString()} units but the bill says ${b.billedUnits}.`, expected: sum.toString(), actual: b.billedUnits }));
  }
  const exp = expectedEnergy(b);
  if (exp === null || b.billedEnergy === undefined) return out;
  const diff = D(b.billedEnergy).minus(exp);
  if (diff.abs().gte("0.01")) {
    const over = diff.gt(0);
    out.push(finding({ id: "util-tariff", domain: "utility", code: "tariff-recompute", severity: over ? "high" : "low", title: over ? "Energy charge is higher than the tariff gives" : "Energy charge is lower than the tariff gives", detail: `${b.touBands?.length ? "Time-of-use bands" : b.tiers?.length ? "Tier slabs" : "The flat rate"} give ${fromCents(toCents(exp))}; the bill charges ${fromCents(toCents(D(b.billedEnergy)))}.`, expected: fromCents(toCents(exp)), actual: fromCents(toCents(D(b.billedEnergy))), atRiskCents: over ? toCents(diff) : 0 }));
  }
  return out;
}

/** Daily standing charge: days × daily rate. */
export function checkStanding(b: UtilityBill): DomainFinding[] {
  if (b.periodDays === undefined || b.standingRate === undefined || b.billedStanding === undefined) return [];
  const exp = D(b.periodDays).times(D(b.standingRate)), diff = D(b.billedStanding).minus(exp);
  if (diff.abs().lt("0.01")) return [];
  const days = D(b.standingRate).gt(0) ? diff.div(D(b.standingRate)).toDecimalPlaces(1).toString() : "?";
  return [finding({ id: "util-standing", domain: "utility", code: "standing-charge", severity: diff.gt(0) ? "medium" : "low", title: diff.gt(0) ? "Standing charge is higher than days × daily rate" : "Standing charge is lower than days × daily rate", detail: `${b.periodDays} days × ${b.standingRate} = ${fromCents(toCents(exp))}, billed ${fromCents(toCents(D(b.billedStanding)))} (about ${days} days of difference).`, expected: fromCents(toCents(exp)), actual: fromCents(toCents(D(b.billedStanding))), atRiskCents: diff.gt(0) ? toCents(diff) : 0 })];
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** An estimated reading well above what this meter normally records. Needs three earlier readings of the same season or period. */
export function checkEstimateSpike(b: UtilityBill, priorUnits: number[], factor = 1.5): DomainFinding[] {
  if (!b.estimated || priorUnits.length < 3) return [];
  const typical = median(priorUnits), billed = D(b.billedUnits).toNumber();
  if (typical <= 0 || billed <= typical * factor) return [];
  const excess = D(billed).minus(typical);
  return [finding({ id: "util-estimate-spike", domain: "utility", code: "estimate-spike", severity: "medium", title: "Estimated reading is far above your normal use", detail: `Estimated ${billed} units against a typical ${typical} (median of ${priorUnits.length} earlier bills). Send a real reading; an estimate that is too high is corrected only when you do.`, expected: `≈ ${typical} units`, actual: `${billed} units (estimated)`, atRiskCents: toCents(excess.times(marginal(b, typical))) })];
}

export interface UsagePoint { units: string; energy: string }
export interface ChangeSplit {
  /** Cost change caused by using more or less (Δunits × old unit price). */
  volumeCents: number;
  /** Cost change caused by a higher or lower unit price (new units × Δunit price). */
  rateCents: number;
  usageDriver: "seasonal" | "unexplained" | "flat";
  rateChanged: boolean;
  verdict: "seasonal" | "rate" | "usage" | "none";
}

/**
 * Splits a bill-to-bill change into a volume part and a price part, then asks whether the volume part is just the season: the same
 * month-to-month move happened a year ago (within 15 points). A price part above 2% of the unit price is a rate question, not weather.
 */
export function explainChange(cur: UsagePoint, prev: UsagePoint, lastYear?: { cur: UsagePoint; prev: UsagePoint }): ChangeSplit {
  const u1 = D(cur.units), u0 = D(prev.units);
  const r1 = u1.gt(0) ? D(cur.energy).div(u1) : D(0), r0 = u0.gt(0) ? D(prev.energy).div(u0) : D(0);
  const volume = u1.minus(u0).times(r0), rate = u1.times(r1.minus(r0));
  const usagePct = u0.gt(0) ? u1.minus(u0).div(u0).toNumber() : 0;
  const rateChanged = r0.gt(0) && r1.minus(r0).abs().div(r0).gte("0.02");
  let usageDriver: ChangeSplit["usageDriver"] = Math.abs(usagePct) < 0.1 ? "flat" : "unexplained";
  if (usageDriver === "unexplained" && lastYear && D(lastYear.prev.units).gt(0)) {
    const seasonal = D(lastYear.cur.units).minus(D(lastYear.prev.units)).div(D(lastYear.prev.units)).toNumber();
    if (Math.abs(usagePct - seasonal) <= 0.15) usageDriver = "seasonal";
  }
  const verdict = rateChanged ? "rate" : usageDriver === "seasonal" ? "seasonal" : usageDriver === "unexplained" ? "usage" : "none";
  return { volumeCents: toCents(volume), rateCents: toCents(rate), usageDriver, rateChanged, verdict };
}

export function checkSeasonality(cur: UsagePoint, prev: UsagePoint, lastYear?: { cur: UsagePoint; prev: UsagePoint }): DomainFinding[] {
  const s = explainChange(cur, prev, lastYear);
  if (s.verdict !== "rate" || s.rateCents <= 0) return [];
  return [finding({ id: "util-rate-shift", domain: "utility", code: "rate-shift", severity: "medium", title: "The price per unit went up, not just the usage", detail: `Of the change, ${fromCents(s.volumeCents)} comes from usage${s.usageDriver === "seasonal" ? " (in line with the same season last year)" : ""} and ${fromCents(s.rateCents)} from a higher price per unit. Check whether a tariff change was notified.`, expected: "unchanged unit price", actual: "higher unit price", atRiskCents: s.rateCents })];
}

export interface UtilityHistory { priorUnits?: number[]; prev?: UsagePoint; lastYear?: { cur: UsagePoint; prev: UsagePoint } }

/** Every utility check for one bill. */
export function auditUtility(b: UtilityBill, h: UtilityHistory = {}): DomainFinding[] {
  const cur: UsagePoint | null = b.billedEnergy !== undefined ? { units: b.billedUnits, energy: b.billedEnergy } : null;
  return [...checkMeter(b), ...checkTariff(b), ...checkStanding(b), ...checkEstimateSpike(b, h.priorUnits ?? []), ...(cur && h.prev ? checkSeasonality(cur, h.prev, h.lastYear) : [])];
}
