/** Turns saved bills into the inputs of levels 9 to 12. Read-only: nothing here creates or changes a finding. */
import { readout } from "@/quant/level21/calibration";
import { D } from "@/lib/audit/money";
import { normalizeDescription } from "@/lib/audit/normalize";
import { isTaxInclusive } from "@/lib/audit/rules/util";
import { isSimulated } from "@/lib/evidence";
import { toCents } from "@/lib/quant/extreme/core";
import type { Currency, Invoice, ISODate, Vendor } from "@/lib/types";
import { vendorSeries } from "@/quant/frontier";
import { median } from "./cents";
import { portfolioShock, type CategorySeries } from "./comovement";
import { cusum } from "./cusum";
import { flatSpells, riseHazard } from "./hazard";
import { kalman } from "./kalman";
import { proveTotal, type Proof, type RoundingBill } from "./rounding";
import { segment } from "./segmentation";
import { splitChange, type Split, type SplitBill } from "./shapley";
import { shockTail } from "./tail";

const usable = (i: Invoice) => !i.isCredit && !i.voided && !isSimulated(i);

/** This vendor's bills up to and including this one, oldest first. */
function history(inv: Invoice, all: Invoice[]) {
  return vendorSeries(inv, all.filter((i) => i.id === inv.id || (usable(i) && !i.excludeFromHistory)));
}

/** Tax and header fees that sit on top of the lines. */
function added(inv: Invoice) {
  const inclusive = isTaxInclusive(inv, D("0.02"));
  const headerFees = inv.lineItems.some((l) => l.kind === "fee") ? 0 : toCents(inv.fees);
  return { inclusive, headerFees, taxCents: inclusive ? 0 : toCents(inv.taxAmount) };
}

function splitBill(inv: Invoice): SplitBill {
  const a = added(inv);
  return {
    totalCents: toCents(inv.total), addedCents: a.taxCents + a.headerFees,
    lines: inv.lineItems.map((l) => ({ key: `${l.kind}|${normalizeDescription(l.description)}`, quantity: l.quantity, unitPrice: l.unitPrice, totalCents: toCents(l.total), surcharge: l.kind === "fee" })),
  };
}

export function billSplit(prev: Invoice, cur: Invoice): Split | null {
  return prev.currency === cur.currency ? splitChange(splitBill(prev), splitBill(cur)) : null;
}

/** A discount may be taken before or after tax; both readings are tried and the wider answer is kept. */
export function billProof(inv: Invoice): Proof | null {
  if (!inv.lineItems.length) return null;
  const a = added(inv), rateOf = (r?: string) => r ?? inv.taxRate;
  const rated = !a.inclusive && a.taxCents > 0 && inv.lineItems.every((l) => rateOf(l.taxRate));
  const lines = inv.lineItems.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, taxRate: rated ? rateOf(l.taxRate) : undefined }));
  const discount = toCents(inv.discounts), fixed = a.headerFees + (rated ? 0 : a.taxCents), totalCents = toCents(inv.total);
  const readings: RoundingBill[] = [{ totalCents, lines, fixedCents: fixed - discount }];
  if (discount && rated && inv.taxRate) readings.push({ totalCents, fixedCents: fixed, lines: [...lines, { quantity: "1", unitPrice: D(inv.discounts).neg().toFixed(2), taxRate: inv.taxRate }] });
  const proofs = readings.map(proveTotal).filter((p): p is Proof => p !== null);
  if (!proofs.length) return null;
  const min = Math.min(...proofs.map((p) => p.minCents)), max = Math.max(...proofs.map((p) => p.maxCents));
  const rules = [...new Set(proofs.flatMap((p) => p.rules))];
  const gapCents = totalCents < min ? min - totalCents : totalCents > max ? totalCents - max : 0;
  return { verdict: rules.length ? "reproduced" : gapCents ? "impossible" : "within-bounds", minCents: min, maxCents: max, totalCents, gapCents, rules };
}

/** Each earlier bill over the median of that vendor's bills before it, in basis points. */
function ratiosBp(all: Invoice[], currency: Currency): number[] {
  const seen = new Map<string, number[]>(), out: number[] = [];
  for (const i of all.filter((x) => usable(x) && x.currency === currency && toCents(x.total) > 0).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt)) {
    const past = seen.get(i.vendorId) ?? [];
    if (past.length >= 2) out.push(Math.round((toCents(i.total) * 10_000) / median(past)));
    seen.set(i.vendorId, [...past, toCents(i.total)]);
  }
  return out;
}

/** `variable` holds the usage-billed vendors: their totals move with use, so no price-rise estimate is made from them. */
export function auditLevels(inv: Invoice, all: Invoice[], variable: ReadonlySet<string> = new Set()) {
  const series = history(inv, all), dates = series.map((i) => i.date), cents = series.map((i) => toCents(i.total));
  const steps = kalman(cents), drift = cusum(cents), segments = segment(cents);
  const usual = cents.length >= 3 ? Math.round(median(cents.slice(0, -1))) : 0;
  const tail = shockTail(ratiosBp(all.filter((i) => i.date <= inv.date), inv.currency));
  const ratio = usual > 0 ? Math.round((cents[cents.length - 1] * 10_000) / usual) : null;
  const own = flatSpells(series.map((i, k) => ({ date: i.date, cents: cents[k] })));
  const others = new Map<string, Invoice[]>();
  for (const i of all) if (usable(i) && i.currency === inv.currency && i.vendorId !== inv.vendorId && !variable.has(i.vendorId) && i.date <= inv.date) others.set(i.vendorId, [...(others.get(i.vendorId) ?? []), i]);
  const pooled = [...own.spells, ...[...others.values()].flatMap((l) => flatSpells(l.sort((a, b) => a.date.localeCompare(b.date)).map((i) => ({ date: i.date, cents: toCents(i.total) }))).spells)];
  const prev = series.at(-2);
  return {
    bills: cents.length, dates, cents, latest: steps.at(-1) ?? null, steps, drift, segments,
    tail, usual, ratioBp: ratio, hazard: variable.has(inv.vendorId) ? null : riseHazard(pooled, own.flatMonths),
    split: prev ? billSplit(prev, inv) : null, previousNumber: prev?.number, proof: billProof(inv),
  };
}
export type LevelAudit = ReturnType<typeof auditLevels>;

/** More than 2% past everything earlier bills have shown, so a season that comes round again is not reported as news. */
const beyond = (now: number[], before: number[]) => before.length > 0 && (Math.min(...now) * 100 > Math.max(...before) * 102 || Math.max(...now) * 100 < Math.min(...before) * 98);

export interface PlainVerdict { id: "creep" | "regime" | "above" | "shock" | "total" | "rise"; text: string }

/** What the main screen says, in plain words. Silent unless there is something to say. */
export function verdicts(a: LevelAudit, money: (cents: number) => string, date: (d: ISODate) => string): PlainVerdict[] {
  const out: PlainVerdict[] = [];
  if (a.proof?.verdict === "impossible") out.push({ id: "total", text: `The total ${money(a.proof.totalCents)} does not follow from the quantities and prices read from this bill. It is ${money(a.proof.gapCents)} ${a.proof.totalCents > a.proof.maxCents ? "more" : "less"} than any rounding could give.` });
  const al = a.drift?.alarm;
  if (al?.direction === "up" && al.excessCents > 0) out.push({ id: "creep", text: `Bills from this vendor have been creeping up since ${date(a.dates[al.start])}: ${money(al.excessCents)} more in total than at the earlier level of ${money(a.drift!.baseline)}.` });
  const last = a.segments.at(-1), before = a.segments.at(-2);
  if (last && before && beyond(a.cents.slice(last.start), a.cents.slice(0, last.start))) out.push({ id: "regime", text: `The usual amount moved from ${money(before.levelCents)} to ${money(last.levelCents)} with the bill of ${date(a.dates[last.start])}.` });
  const now = a.cents.at(-1)!, earlier = a.cents.slice(0, -1), top = Math.max(0, ...earlier);
  if (a.latest && a.bills >= 5 && now > a.latest.hi && now > top && beyond([now], earlier)) out.push({ id: "above", text: `This bill is ${money(now - top)} higher than any earlier bill from this vendor.` });
  if (a.tail && a.ratioBp !== null && a.ratioBp > a.tail.thresholdBp && a.tail.above(a.ratioBp) < 0.05) out.push({ id: "shock", text: `A bill this far above this vendor's usual ${money(a.usual)} is rare in your history.` });
  const h = a.hazard;
  if (h && h.flatMonths >= 6 && h.probability >= 0.25 && readout(h.probability, h.n).state === "OK") out.push({ id: "rise", text: `This price has not gone up for ${h.flatMonths} months. Judging by your other bills, there is about a ${Math.round(h.probability * 100)}% chance of a rise within ${h.horizonMonths} months.` });
  return out;
}

/** Monthly totals per vendor category over the finished months, for the co-movement adjustment. */
export function categoryShock(all: Invoice[], vendors: Vendor[], currency: Currency, asOf: ISODate) {
  const bills = all.filter((i) => usable(i) && i.currency === currency && toCents(i.total) > 0 && /^\d{4}-\d{2}/.test(i.date) && i.date.slice(0, 7) < asOf.slice(0, 7));
  if (!bills.length) return null;
  const months: string[] = [];
  let [y, m] = bills.map((i) => i.date).sort()[0].split("-").map(Number);
  for (let k = `${y}-${String(m).padStart(2, "0")}`; k < asOf.slice(0, 7); k = `${y}-${String(m).padStart(2, "0")}`) { months.push(k); if (++m > 12) { m = 1; y++; } }
  const window = months.slice(-36), byId = new Map(vendors.map((v) => [v.id, v.category as string]));
  const series = new Map<string, number[]>();
  for (const b of bills) {
    const at = window.indexOf(b.date.slice(0, 7));
    if (at < 0) continue;
    const name = byId.get(b.vendorId) ?? "Other", row = series.get(name) ?? window.map(() => 0);
    row[at] += toCents(b.total);
    series.set(name, row);
  }
  const list: CategorySeries[] = [...series].map(([name, row]) => ({ name, months: row })).sort((a, b) => a.name.localeCompare(b.name));
  return list.length >= 2 ? portfolioShock(list) : null;
}
