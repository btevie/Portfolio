/** When the eigen risico is likely to be used up: visits arrive at random (Poisson), each with a skewed (log-normal) cost. Every input is the person's own guess. */
import { seeded } from "./rng";

export const SPREADS = { low: 0.4, medium: 0.9, high: 1.4 } as const;
export interface SimInput { visitsPerYear: number; typicalCost: number; spread: keyof typeof SPREADS; deductible: number; used: number; /** 1–12: the first month simulated. */ fromMonth: number }
export interface SimResult { /** Chance it is used up by the end of each month from `fromMonth` to December. */ byMonth: { month: number; chance: number }[]; byYearEnd: number; /** First month with at least an even chance, or null. */ likelyMonth: number | null; expectedOwnCost: number }

export function simulateDeductible(i: SimInput, runs = 4000): SimResult {
  const rand = seeded(JSON.stringify(i));
  const rate = Math.min(200, Math.max(0, i.visitsPerYear || 0)) / 12, mu = Math.log(Math.max(0.01, i.typicalCost || 0)), sigma = SPREADS[i.spread];
  const left = Math.max(0, i.deductible - i.used);
  const months = Array.from({ length: 13 - i.fromMonth }, (_, k) => i.fromMonth + k);
  const hits = months.map(() => 0);
  let paid = 0;
  for (let r = 0; r < runs; r++) {
    let spent = 0;
    months.forEach((_, k) => {
      // Poisson count by counting exponential gaps inside one month.
      for (let t = -Math.log(1 - rand()); t < rate; t -= Math.log(1 - rand())) {
        const z = Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
        spent += Math.exp(mu + sigma * z);
      }
      if (spent >= left) hits[k]++;
    });
    paid += Math.min(left, spent);
  }
  const byMonth = months.map((month, k) => ({ month, chance: hits[k] / runs }));
  return { byMonth, byYearEnd: byMonth[byMonth.length - 1]?.chance ?? 0, likelyMonth: byMonth.find((m) => m.chance >= 0.5)?.month ?? null, expectedOwnCost: paid / runs };
}
