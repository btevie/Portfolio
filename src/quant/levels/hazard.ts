/**
 * Level 12: the chance that a price which has stayed flat goes up soon. Kaplan–Meier on how long past prices lasted
 * (a price still running counts as not yet risen); where too few lasted this long, a constant monthly rate instead.
 */
import { kaplanMeier, type Spell } from "../../lib/econ/survival";
import { assertCents } from "./cents";

const MONTH_MS = 30.44 * 86_400_000;
export const MIN_RISES = 3;

/** Flat stretches in one vendor's bills, oldest first. More than 1% up ends one as a rise; more than 1% down ends it without one. */
export function flatSpells(bills: { date: string; cents: number }[]): { spells: Spell[]; flatMonths: number } {
  assertCents(bills.map((b) => b.cents));
  if (!bills.length) return { spells: [], flatMonths: 0 };
  const months = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / MONTH_MS));
  const spells: Spell[] = [];
  let start = bills[0].date, price = bills[0].cents;
  for (const b of bills.slice(1)) {
    if (price > 0 && b.cents * 100 > price * 101) { spells.push({ months: Math.max(1, months(start, b.date)), rose: true }); start = b.date; price = b.cents; }
    else if (b.cents * 100 < price * 99 || (price <= 0 && b.cents > 0)) { const held = months(start, b.date); if (held > 0) spells.push({ months: held, rose: false }); start = b.date; price = b.cents; }
  }
  const flatMonths = months(start, bills[bills.length - 1].date);
  if (flatMonths > 0) spells.push({ months: flatMonths, rose: false });
  return { spells, flatMonths };
}

export interface Hazard { probability: number; horizonMonths: number; flatMonths: number; rises: number; /** Flat stretches the estimate rests on. */ n: number; method: "Kaplan–Meier" | "constant rate" }

export function riseHazard(spells: Spell[], flatMonths: number, horizonMonths = 6): Hazard | null {
  const rises = spells.filter((s) => s.rose).length;
  if (rises < MIN_RISES) return null;
  const base = { horizonMonths, flatMonths, rises, n: spells.length };
  if (spells.filter((s) => s.months > flatMonths).length >= 3) {
    const curve = kaplanMeier(spells), at = (t: number) => curve.filter((p) => p.month <= t).at(-1)?.survival ?? 1;
    const now = at(flatMonths);
    if (now > 0) return { ...base, probability: 1 - at(flatMonths + horizonMonths) / now, method: "Kaplan–Meier" };
  }
  const exposure = spells.reduce((s, x) => s + x.months, 0);
  return { ...base, probability: 1 - Math.exp((-rises / exposure) * horizonMonths), method: "constant rate" };
}
