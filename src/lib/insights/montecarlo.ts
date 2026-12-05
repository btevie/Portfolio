export interface MonthlyBill { date: string; total: number }
export interface Forecast { months: number; p10: number; p50: number; p90: number; annualP50: number }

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
  return { months: series.length, p10: q(month, 0.1), p50: q(month, 0.5), p90: q(month, 0.9), annualP50: q(year, 0.5) };
}
