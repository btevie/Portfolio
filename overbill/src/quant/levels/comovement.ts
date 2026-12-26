/**
 * Level 10: how much worse a bad month gets when categories spike together. Each category's shortfall above its own average is
 * combined as √(eᵀRe), where R takes the larger of the ordinary correlation and the share of shared spikes for each pair.
 * R = identity gives the independent figure; R = all ones gives the everything-at-once figure.
 */
import { assertCents, sum } from "./cents";

export interface CategorySeries { name: string; /** One total per month, the same months for every category. */ months: number[] }
export interface Pair { a: string; b: string; correlation: number; /** Of the months where one of the two spiked, the share where both did. */ together: number }
export interface Shock { months: number; meanCents: number; independentCents: number; adjustedCents: number; comonotoneCents: number; pairs: Pair[] }

export const MIN_SHOCK_MONTHS = 12;

export function correlation(x: number[], y: number[]): number {
  const n = x.length, mx = sum(x) / n, my = sum(y) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx > 0 && syy > 0 ? Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy))) : 0;
}

/** A spike is a month above the category's own 80th percentile. A category that never varies has none. */
function spikes(v: number[]): boolean[] {
  const s = [...v].sort((a, b) => a - b), q = s[Math.ceil(0.8 * s.length) - 1];
  return v.map((x) => x > q);
}
export function tailTogether(x: number[], y: number[]): number {
  const a = spikes(x), b = spikes(y);
  const both = a.filter((v, i) => v && b[i]).length, either = a.filter((v, i) => v || b[i]).length;
  return either ? both / either : 0;
}

export function portfolioShock(series: CategorySeries[], level = 0.95): Shock | null {
  const months = series[0]?.months.length ?? 0;
  if (months < MIN_SHOCK_MONTHS || series.some((s) => s.months.length !== months)) return null;
  series.forEach((s) => assertCents(s.months));
  const mean = series.map((s) => sum(s.months) / months);
  const excess = series.map((s, i) => {
    const sorted = [...s.months].sort((a, b) => a - b), tail = sorted.slice(Math.ceil(level * months) - 1);
    return Math.max(0, sum(tail) / tail.length - mean[i]);
  });
  const pairs: Pair[] = [], R = series.map((_, i) => series.map((__, j): number => (i === j ? 1 : 0)));
  for (let i = 0; i < series.length; i++) for (let j = i + 1; j < series.length; j++) {
    const rho = correlation(series[i].months, series[j].months), together = tailTogether(series[i].months, series[j].months);
    R[i][j] = R[j][i] = Math.max(0, rho, together);
    pairs.push({ a: series[i].name, b: series[j].name, correlation: rho, together });
  }
  const total = sum(mean), spread = Math.sqrt(sum(excess.map((e, i) => sum(excess.map((f, j) => e * f * R[i][j])))));
  return {
    months, meanCents: Math.round(total),
    independentCents: Math.round(total + Math.sqrt(sum(excess.map((e) => e * e)))),
    adjustedCents: Math.round(total + spread),
    comonotoneCents: Math.round(total + sum(excess)),
    pairs: pairs.sort((a, b) => Math.max(b.correlation, b.together) - Math.max(a.correlation, a.together)),
  };
}
