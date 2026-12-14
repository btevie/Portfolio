import { robustBaseline } from "../../quant/robust";

export const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return !s.length ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Iglewicz–Hoaglin: 0.6745·(x − median)/MAD. A flat history (MAD 0) falls back to the floored robust scale. */
export function madZ(x: number, history: number[]): { z: number; median: number; mad: number } | null {
  const base = robustBaseline(history);
  if (!base) return null;
  const med = median(history), mad = median(history.map((v) => Math.abs(v - med)));
  return { z: mad > 0 ? (0.6745 * (x - med)) / mad : (x - base.median) / base.scale, median: med, mad };
}

/** Mean ± k·σ (population). */
export function sigmaBand(values: number[], k = 1.5): [number, number] | null {
  if (values.length < 3) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
  return [mean - k * sd, mean + k * sd];
}
