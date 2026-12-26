/**
 * Level 16: billing cadence from the bill dates themselves. A point-process periodogram (the DFT of the dates) finds the dominant
 * period, an integer-day schedule check names it, and a Lomb–Scargle pass looks for a repeating pattern in the amounts.
 * Days are whole days since 1970-01-01 and money is integer cents. Pure and deterministic.
 */
import { lombScargle, type Peak } from "@/lib/quant/lab/periodicity";

export interface Hit { id: string; day: number; cents: number }

export type CycleKind = "weekly" | "fortnightly" | "28-day" | "30-day" | "monthly" | "quarterly" | "semi-annual" | "annual" | "irregular";
export interface Cycle { kind: CycleKind; periodDays: number; perYear: number; /** Share of gaps that fit the named schedule. */ fit: number }
export interface OffCycle { id: string; otherId: string; gapDays: number; sameAmount: boolean }
export interface Spikes { every: "quarterly" | "semi-annual"; ids: string[]; usualCents: number }

export const MIN_GAPS = 4;
const MONTH = 30.4375;

/** Squared length of the mean phase vector at one period: 1 when every date sits at the same point of the cycle, near 0 when spread. */
export function rayleighPower(days: number[], period: number): number {
  let c = 0, s = 0;
  for (const d of days) { const a = (2 * Math.PI * (d - days[0])) / period; c += Math.cos(a); s += Math.sin(a); }
  return days.length ? (c * c + s * s) / (days.length * days.length) : 0;
}

/**
 * The dominant period of the dates. A real cycle of P days also scores at P/2, P/3 and so on, so the LONGEST period within 90% of the
 * best score is taken. Periods over half the observed span are not searched: any dates look periodic there.
 */
export function periodogram(days: number[]): { periodDays: number; power: number } | null {
  if (days.length < MIN_GAPS + 1) return null;
  const span = days[days.length - 1] - days[0], longest = Math.min(400, span / 2), shortest = 5;
  if (!(longest > shortest)) return null;
  const lo = 1 / longest, hi = 1 / shortest, steps = Math.min(4000, Math.ceil((hi - lo) * span * 8));
  const periods = [...Array.from({ length: steps + 1 }, (_, i) => 1 / (lo + ((hi - lo) * i) / steps)), ...[7, 14, 28, 30, MONTH, 3 * MONTH, 6 * MONTH].filter((p) => p >= shortest && p <= longest)];
  const scored = periods.map((p) => ({ periodDays: p, power: rayleighPower(days, p) }));
  const top = scored.reduce((a, b) => Math.max(a, b.power), 0);
  // Climb from the longest qualifying period to the crest of its own peak.
  const near = scored.filter((x) => x.power >= 0.9 * top).sort((a, b) => b.periodDays - a.periodDays)[0];
  return scored.filter((x) => Math.abs(x.periodDays / near.periodDays - 1) <= 0.05).reduce((a, b) => (b.power > a.power ? b : a), near);
}

const middle = (v: number[]) => { const s = [...v].sort((a, b) => a - b), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
const gapsOf = (days: number[]) => days.slice(1).map((d, i) => d - days[i]);
/** Share of gaps that are 1, 2 or 3 whole cycles (a missed bill is still on schedule), within `slack` days per gap. */
const fitOf = (gaps: number[], period: number, slack: number) => gaps.filter((g) => [1, 2, 3].some((m) => Math.abs(g - m * period) <= slack)).length / gaps.length;

/** Share of dates that keep the same day of the month (within 3 days, wrapping at the month end). */
function monthAnchor(days: number[]): number {
  const dom = days.map((d) => new Date(d * 86_400_000).getUTCDate());
  const near = (a: number, b: number) => Math.min(Math.abs(a - b), 30 - Math.abs(a - b)) <= 3;
  return Math.max(...dom.map((a) => dom.filter((b) => near(a, b)).length)) / dom.length;
}

/** Drop a date that lands less than half a usual gap after another, keeping whichever sits closer to the rhythm: extras must not hide the schedule. */
function regularDays(days: number[]): number[] {
  const usual = middle(gapsOf(days)), kept = [days[0]];
  for (const d of days.slice(1)) {
    const last = kept[kept.length - 1];
    if (d - last >= usual / 2) kept.push(d);
    else if (kept.length > 1) { const want = kept[kept.length - 2] + usual; if (Math.abs(d - want) < Math.abs(last - want)) kept[kept.length - 1] = d; }
  }
  return kept;
}

export function findCycle(hits: Hit[]): Cycle | null {
  const distinct = [...new Set(hits.map((h) => h.day))].sort((a, b) => a - b);
  if (distinct.length < MIN_GAPS + 1) return null;
  const days = regularDays(distinct), gaps = gapsOf(days);
  if (gaps.length < MIN_GAPS) return null;
  const typical = middle(gaps), at = (kind: CycleKind, periodDays: number, perYear: number, fit: number): Cycle => ({ kind, periodDays, perYear, fit });
  const fixed = (kind: CycleKind, p: number, perYear: number, slack: number) => (Math.abs(typical - p) <= slack && fitOf(gaps, p, slack) >= 0.8 ? at(kind, p, perYear, fitOf(gaps, p, slack)) : null);
  // Fixed-day cycles first. 30 days must be exact, otherwise calendar-month billing (28 to 31 days) would pass as it.
  const exact = fixed("weekly", 7, 52, 1) ?? fixed("fortnightly", 14, 26, 1) ?? fixed("28-day", 28, 13, 1) ?? fixed("30-day", 30, 12, 0);
  if (exact) return exact;
  for (const [kind, months] of [["monthly", 1], ["quarterly", 3], ["semi-annual", 6], ["annual", 12]] as const) {
    const fit = fitOf(gaps, months * MONTH, 4);
    if (Math.abs(typical - months * MONTH) <= 4 && fit >= 0.8 && monthAnchor(days) >= 0.8) return at(kind, months * MONTH, 12 / months, fit);
  }
  return at("irregular", typical, Math.max(1, Math.round(365.25 / Math.max(1, typical))), fitOf(gaps, typical, Math.max(1, typical * 0.1)));
}

/** Bills landing less than half a cycle after the one before. Needs a named schedule. */
export function offCycle(hits: Hit[], cycle: Cycle): OffCycle[] {
  if (cycle.kind === "irregular") return [];
  const s = [...hits].sort((a, b) => a.day - b.day || a.id.localeCompare(b.id));
  return s.slice(1).flatMap((h, i) => {
    const p = s[i], gapDays = h.day - p.day;
    return gapDays < cycle.periodDays / 2 ? [{ id: h.id, otherId: p.id, gapDays, sameAmount: Math.abs(h.cents - p.cents) <= Math.max(1, Math.floor(Math.max(h.cents, p.cents) / 100)) }] : [];
  });
}

/** Bills well above the usual amount that return every three or six months. Needs at least three of them. */
export function amountSpikes(hits: Hit[]): Spikes | null {
  if (hits.length < 6) return null;
  const usualCents = Math.round(middle(hits.map((h) => h.cents))), mad = Math.round(middle(hits.map((h) => Math.abs(h.cents - usualCents))));
  const limit = usualCents + Math.max(100, Math.floor((usualCents * 15) / 100), 3 * mad);
  const high = hits.filter((h) => h.cents > limit).sort((a, b) => a.day - b.day);
  if (high.length < 3 || high.length * 2 > hits.length) return null;
  const gaps = gapsOf(high.map((h) => h.day));
  const every = gaps.every((g) => Math.abs(g - 3 * MONTH) <= 15) ? "quarterly" : gaps.every((g) => Math.abs(g - 6 * MONTH) <= 15) ? "semi-annual" : null;
  return every && { every, ids: high.map((h) => h.id), usualCents };
}

export interface SpectralRead { n: number; cycle: Cycle | null; peak: { periodDays: number; power: number } | null; amountPeak: Peak | null; spikes: Spikes | null; extras: OffCycle[] }

export function spectralCadence(hits: Hit[]): SpectralRead {
  const s = [...hits].sort((a, b) => a.day - b.day || a.id.localeCompare(b.id)).slice(-120);
  const cycle = findCycle(s);
  return {
    n: s.length, cycle, peak: periodogram([...new Set(s.map((h) => h.day))]),
    amountPeak: lombScargle(s.map((h) => ({ date: new Date(h.day * 86_400_000).toISOString().slice(0, 10), cents: h.cents }))),
    spikes: amountSpikes(s), extras: cycle ? offCycle(s, cycle) : [],
  };
}
