/** Periodicity measured on the real bill dates, so uneven gaps and missing months do not distort it. */
import { daysBetween, parseISO } from "../../audit/normalize";
import { mean, median, seededRng } from "../extreme/core";

export interface Point { date: string; cents: number }

export interface Cadence { gapDays: number; perYear: number; fourWeekly: boolean }

/** "Every 28 days" is 13 bills a year, not 12. Needs at least 4 gaps, mostly of 27 to 29 days. */
export function cadence(points: Point[]): Cadence | null {
  const days = [...new Set(points.map((p) => p.date))].map((d) => parseISO(d)).filter((d): d is number => d !== null).sort((a, b) => a - b);
  const gaps = days.slice(1).map((d, i) => daysBetween(days[i], d));
  if (gaps.length < 4) return null;
  const gapDays = median(gaps);
  const fourWeekly = gaps.filter((g) => g >= 27 && g <= 29).length / gaps.length >= 0.8 && gapDays <= 28.5;
  return { gapDays, perYear: fourWeekly ? 13 : Math.max(1, Math.round(365.25 / gapDays)), fourWeekly };
}

export interface Peak { periodDays: number; power: number; pValue: number }

/** Lomb–Scargle power at one period, normalised to 0..1 (share of variance a sinusoid of that period explains). */
function power(t: number[], y: number[], variance: number, period: number): number {
  const w = (2 * Math.PI) / period;
  let s2 = 0, c2 = 0;
  for (const x of t) { s2 += Math.sin(2 * w * x); c2 += Math.cos(2 * w * x); }
  const tau = Math.atan2(s2, c2) / (2 * w);
  let yc = 0, ys = 0, cc = 0, ss = 0;
  for (let i = 0; i < t.length; i++) {
    const c = Math.cos(w * (t[i] - tau)), s = Math.sin(w * (t[i] - tau));
    yc += y[i] * c; ys += y[i] * s; cc += c * c; ss += s * s;
  }
  return ((cc > 1e-9 ? (yc * yc) / cc : 0) + (ss > 1e-9 ? (ys * ys) / ss : 0)) / variance;
}

/** The strongest repeating period in the amounts, or null when shuffled amounts do as well (seeded permutation test, p > 0.05). */
export function lombScargle(points: Point[], shuffles = 199): Peak | null {
  const rows = points.map((p) => [parseISO(p.date), p.cents]).filter((r): r is number[] => r[0] !== null).sort((a, b) => a[0] - b[0]).slice(-120);
  if (rows.length < 8) return null;
  const t = rows.map((r) => daysBetween(rows[0][0], r[0]));
  const gaps = t.slice(1).map((v, i) => v - t[i]).filter((g) => g > 0);
  const shortest = 2 * median(gaps), longest = t[t.length - 1] / 2;
  if (!gaps.length || !(longest > shortest)) return null;
  // Remove a straight-line trend first, so a steady price rise is not read as a long cycle.
  const mt = mean(t), my = mean(rows.map((r) => r[1]));
  const slope = t.reduce((a, x, i) => a + (x - mt) * (rows[i][1] - my), 0) / t.reduce((a, x) => a + (x - mt) ** 2, 0);
  const y = rows.map((r, i) => r[1] - my - slope * (t[i] - mt));
  const variance = y.reduce((a, v) => a + v * v, 0);
  if (!(variance > 1)) return null;
  const periods = Array.from({ length: 200 }, (_, i) => 1 / (1 / longest + (i / 199) * (1 / shortest - 1 / longest)));
  const best = (values: number[]) => periods.reduce((top, p) => { const q = power(t, values, variance, p); return q > top.power ? { periodDays: p, power: q } : top; }, { periodDays: 0, power: 0 });
  const found = best(y), rng = seededRng(`ls:${y.join(",")}`);
  let beats = 0;
  for (let b = 0; b < shuffles; b++) {
    const s = [...y];
    for (let i = s.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [s[i], s[j]] = [s[j], s[i]]; }
    if (best(s).power >= found.power - 1e-12) beats++;
  }
  const pValue = (beats + 1) / (shuffles + 1);
  return pValue <= 0.05 ? { ...found, pValue } : null;
}
