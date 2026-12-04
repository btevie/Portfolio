/** Median/MAD baseline that still works when a flat fee makes MAD zero. */
export interface Robust { median: number; scale: number; method: "mad" | "meanad" | "floor" }

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function robustBaseline(history: number[]): Robust | null {
  const v = history.filter(Number.isFinite);
  if (v.length < 3) return null;
  const med = median(v), dev = v.map((x) => Math.abs(x - med));
  const mad = median(dev) / 0.6745, meanad = 1.253314 * (dev.reduce((a, b) => a + b, 0) / dev.length);
  // Minimum tolerance: 1% of the median (at least one cent), so rounding noise never looks extreme.
  const floor = Math.max(Math.abs(med) * 0.01, 0.01);
  const raw = mad > 0 ? mad : meanad;
  return { median: med, scale: Math.max(raw, floor), method: raw < floor ? "floor" : mad > 0 ? "mad" : "meanad" };
}

export const modifiedZ = (x: number, b: Robust) => (x - b.median) / b.scale;
export const priceBand = (b: Robust, k = 2): [number, number] => [b.median - k * b.scale, b.median + k * b.scale];
