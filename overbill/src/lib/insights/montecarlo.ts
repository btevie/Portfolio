export interface MonthlyBill { date: string; total: number }
export interface Forecast { months: number; p5: number; p50: number; p95: number; annualP50: number }

const MAX_MONTHS = 24;
const index = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bootstrap of past monthly totals (one currency). Seeded, so the same data gives the same answer. Needs 3+ months with bills. */
export function forecastSpend(bills: MonthlyBill[], runs = 4000, seed = 42): Forecast | null {
  const byMonth = new Map<number, number>();
  for (const b of bills) byMonth.set(index(b.date), (byMonth.get(index(b.date)) ?? 0) + b.total);
  const last = Math.max(...byMonth.keys()), first = Math.max(Math.min(...byMonth.keys()), last - MAX_MONTHS + 1);
  if ([...byMonth.keys()].filter((m) => m >= first).length < 3) return null;
  const series = Array.from({ length: last - first + 1 }, (_, i) => byMonth.get(first + i) ?? 0);
  const rand = rng(seed);
  const pick = () => series[Math.floor(rand() * series.length)];
  const month = Array.from({ length: runs }, pick).sort((a, b) => a - b);
  const year = Array.from({ length: runs }, () => { let s = 0; for (let k = 0; k < 12; k++) s += pick(); return s; }).sort((a, b) => a - b);
  const q = (a: number[], p: number) => Math.round(a[Math.floor(p * (a.length - 1))] * 100) / 100;
  return { months: series.length, p5: q(month, 0.05), p50: q(month, 0.5), p95: q(month, 0.95), annualP50: q(year, 0.5) };
}

export interface DeductibleOdds { months: number; byMonth: { month: number; p: number }[] }

/**
 * Chance of using up what is left of a yearly deductible by the end of each remaining month, from 1,000 resampled futures.
 * `history` is what counted toward it in past calendar months, quiet months included as 0. The current month is left out: it
 * is already partly in `remaining`. Needs six months with at least two charges.
 */
export function deductibleOdds(history: number[], remaining: number, month: number, runs = 1000, seed = 42): DeductibleOdds | null {
  if (history.length < 6 || history.filter((v) => v > 0).length < 2 || !(remaining > 0) || month >= 12) return null;
  const rand = rng(seed), hits = new Array<number>(12 - month).fill(0);
  for (let r = 0; r < runs; r++) {
    let spent = 0;
    for (let k = 0; k < hits.length; k++) { spent += history[Math.floor(rand() * history.length)]; if (spent >= remaining - 0.005) hits[k]++; }
  }
  return { months: history.length, byMonth: hits.map((h, k) => ({ month: month + 1 + k, p: h / runs })) };
}
