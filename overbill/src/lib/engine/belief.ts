/**
 * Dempster-Shafer fusion of several reads of one figure. Each read backs exactly one value with its reliability and leaves the rest
 * to "don't know". The result is one of the values that was actually read, or a request for review: figures are never averaged.
 *
 * Reads of the same picture are not truly independent, so a pass is never used to certify a figure, only to decide what to ask about.
 * Arithmetic is exact (BigInt over a common denominator of 100 per read).
 */
export interface Reading { /** The value as read, e.g. minor units as a string. */ value: string; /** Reliability, 0-99. 100 would let one read overrule all others, so it is capped. */ weight: number }
export interface Fusion {
  verdict: "agreed" | "review";
  /** The best supported value. Only to be relied on when `verdict` is "agreed". */
  value?: string;
  /** Belief in `value` after the conflicting mass is removed, in whole percent (rounded down). */
  belief: bigint;
  /** Share of the combined mass on which the reads contradict each other, in whole percent (rounded up). */
  conflict: bigint;
}

/** Above this much contradiction the normalised beliefs are not to be trusted (Zadeh's paradox), whatever they say. */
export const MAX_CONFLICT = BigInt(30);
export const MIN_BELIEF = BigInt(60);

export function fuseReadings(readings: readonly Reading[]): Fusion {
  const zero = BigInt(0), hundred = BigInt(100);
  let theta = BigInt(1), scale = BigInt(1);
  const mass = new Map<string, bigint>();
  for (const r of readings) {
    const w = BigInt(Math.min(99, Math.max(0, Math.round(Number.isFinite(r.weight) ? r.weight : 0))));
    if (w === zero) continue;
    const rest = hundred - w;
    for (const [v, m] of mass) mass.set(v, v === r.value ? m * hundred : m * rest);
    mass.set(r.value, (mass.get(r.value) ?? zero) + theta * w);
    theta *= rest;
    scale *= hundred;
  }
  const committed = [...mass.values()].reduce((a, b) => a + b, zero), alive = committed + theta;
  if (!mass.size || alive === zero) return { verdict: "review", belief: zero, conflict: zero };
  const [value, top] = [...mass].sort((a, b) => (a[1] === b[1] ? (a[0] < b[0] ? -1 : 1) : a[1] > b[1] ? -1 : 1))[0];
  const conflict = ((scale - alive) * hundred + scale - BigInt(1)) / scale;
  const belief = (top * hundred) / alive;
  return { verdict: conflict <= MAX_CONFLICT && belief >= MIN_BELIEF ? "agreed" : "review", value, belief, conflict };
}
