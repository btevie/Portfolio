import { neumaierSum } from "../level19/stable";
import { roundCents } from "../levels58/core";
import type { Forecast } from "./volatility";

/** Pinball (quantile) loss: q·(y−f) when the bill came in above the forecast quantile f, (1−q)·(f−y) when below. */
export const pinball = (actual: number, forecast: number, q: number): number => (actual >= forecast ? q * (actual - forecast) : (1 - q) * (forecast - actual));

export interface ForecastScore { n: number; mae: number; rmse: number; pinball10: number; pinball50: number; pinball90: number; /** Share of bills inside the 10%–90% band; 0.8 is calibrated. */ coverage80: number }

const Z90 = 1.2815515655446004;
export function scoreForecasts(rows: readonly Forecast[]): ForecastScore | null {
  const n = rows.length;
  if (!n) return null;
  const avg = (f: (r: Forecast) => number) => neumaierSum(rows.map(f)) / n;
  return {
    n,
    mae: roundCents(avg((r) => Math.abs(r.actual - r.point))),
    rmse: roundCents(Math.sqrt(avg((r) => (r.actual - r.point) ** 2))),
    pinball10: roundCents(avg((r) => pinball(r.actual, r.point - Z90 * r.sigma, 0.1))),
    pinball50: roundCents(avg((r) => pinball(r.actual, r.point, 0.5))),
    pinball90: roundCents(avg((r) => pinball(r.actual, r.point + Z90 * r.sigma, 0.9))),
    coverage80: avg((r) => (Math.abs(r.actual - r.point) <= Z90 * r.sigma ? 1 : 0)),
  };
}
