/**
 * CUSUM and Page-Hinkley over a recurring unit rate, to see a slow creep before any single month looks like a rise.
 * Integers throughout: rates in micro-cents, moves in basis points of the starting rate.
 */
export interface RatePoint { date: string; rateMicro: number }
export interface CreepSignal {
  detector: "cusum" | "page_hinkley";
  /** Index of the point where the statistic crossed its limit, and where its run began. */
  at: number; start: number;
}
export interface RateCreep {
  baselineMicro: number; latestMicro: number; riseBp: number; points: number;
  signals: CreepSignal[];
  /** True when no single step was large enough for a month-over-month check to report. */
  everyStepSmall: boolean;
  /** True when the rate never fell back by more than the slack: a creep, not a price that wobbles. */
  steady: boolean;
}

export const CREEP = { slackBp: 50, limitBp: 400, stepBp: 500, baseline: 3, minPoints: 5 };

export function rateCreep(series: readonly RatePoint[]): RateCreep | null {
  if (series.length < CREEP.minPoints || series.some((p) => !Number.isSafeInteger(p.rateMicro) || p.rateMicro <= 0)) return null;
  const points = [...series].sort((a, b) => a.date.localeCompare(b.date));
  const first = points.slice(0, CREEP.baseline).map((p) => p.rateMicro).sort((a, b) => a - b);
  const base = first[CREEP.baseline >> 1];
  const x = points.map((p) => Math.round(((p.rateMicro - base) * 10_000) / base));

  const signals: CreepSignal[] = [];
  let s = 0, start = 0, hit: CreepSignal | null = null;
  x.forEach((v, i) => {
    if (s === 0) start = i;
    s = Math.max(0, s + v - CREEP.slackBp);
    if (s === 0) hit = null; // back to normal: an old alarm does not stand
    else if (!hit && s > CREEP.limitBp) hit = { detector: "cusum", at: i, start };
  });
  if (hit) signals.push(hit);

  let total = 0, m = 0, min = 0, minAt = 0, ph: CreepSignal | null = null;
  x.forEach((v, i) => {
    total += v;
    m += v - Math.trunc(total / (i + 1)) - CREEP.slackBp;
    if (m <= min) { min = m; minAt = i; ph = null; }
    else if (!ph && m - min > CREEP.limitBp) ph = { detector: "page_hinkley", at: i, start: Math.min(minAt + 1, i) };
  });
  if (ph) signals.push(ph);

  const latest = points[points.length - 1].rateMicro;
  return {
    baselineMicro: base, latestMicro: latest, riseBp: x[x.length - 1], points: points.length, signals,
    steady: x.every((v, i) => !i || v >= x[i - 1] - CREEP.slackBp),
    everyStepSmall: points.every((p, i) => !i || (p.rateMicro - points[i - 1].rateMicro) * 10_000 < CREEP.stepBp * points[i - 1].rateMicro),
  };
}
