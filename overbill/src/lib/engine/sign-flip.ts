/**
 * Which figures, read with the opposite sign, would close a gap to the cent. Exact BigInt minor units; proposals only.
 * Flipping an amount `a` moves the sum of the lines by -2a, so the gap (stated total − computed) moves by +2a: a set closes it when Σa = -gap/2.
 */
export interface SignFlips {
  /** Index sets of the smallest size that closes the gap. Empty when none was found within the bounds. */
  sets: number[][];
  /** True when more sets of that size exist than are listed, or the answer may lie in a set too large to have been searched. */
  truncated: boolean;
}

/** Above this many non-zero figures nothing is searched: an incomplete search could not say which set is smallest. */
export const MAX_FIGURES = 300;

export function signFlipSets(amounts: readonly bigint[], gap: bigint, { maxSets = 5 } = {}): SignFlips {
  const zero = BigInt(0), two = BigInt(2);
  if (gap === zero || gap % two !== zero) return { sets: [], truncated: false };
  const target = -gap / two;
  const pool = amounts.map((a, i) => ({ a, i })).filter((x) => x.a !== zero);
  if (pool.length > MAX_FIGURES) return { sets: [], truncated: true };
  const n = pool.length, sets: number[][] = [];
  let more = false;
  /** Keeps a set; true once one more than can be listed has turned up, which ends the search. */
  const keep = (...at: number[]) => (sets.length < maxSets ? (sets.push(at.map((j) => pool[j].i)), false) : (more = true));
  const done = () => ({ sets, truncated: more });

  // Sizes 1 to 4 by meeting in the middle: pairs are indexed by their sum, so size 4 costs n² look-ups, not n⁴.
  const singles = new Map<bigint, number[]>();
  for (let i = 0; i < n; i++) { if (pool[i].a === target && keep(i)) return done(); singles.set(pool[i].a, [...(singles.get(pool[i].a) ?? []), i]); }
  if (sets.length) return done();
  for (let i = 0; i < n; i++) for (const j of after(singles.get(target - pool[i].a), i)) if (keep(i, j)) return done();
  if (sets.length) return done();
  const pairs = new Map<bigint, [number, number][]>();
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const sum = pool[i].a + pool[j].a; const at = pairs.get(sum); if (at) at.push([i, j]); else pairs.set(sum, [[i, j]]); }
  for (let i = 0; i < n; i++) for (const [j, k] of pairsAfter(pairs.get(target - pool[i].a), i)) if (keep(i, j, k)) return done();
  if (sets.length) return done();
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (const [k, l] of pairsAfter(pairs.get(target - pool[i].a - pool[j].a), j)) if (keep(i, j, k, l)) return done();
  return { sets, truncated: more || (!sets.length && n > 4) };
}

/** The entries of an ascending list that come after position `i`, found by halving so a long run of equal figures costs nothing. */
function firstAfter<T>(list: readonly T[], i: number, key: (x: T) => number): number {
  let lo = 0, hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (key(list[mid]) > i) hi = mid; else lo = mid + 1; }
  return lo;
}
function* after(list: readonly number[] | undefined, i: number) { if (list) for (let k = firstAfter(list, i, (x) => x); k < list.length; k++) yield list[k]; }
function* pairsAfter(list: readonly [number, number][] | undefined, i: number) { if (list) for (let k = firstAfter(list, i, (x) => x[0]); k < list.length; k++) yield list[k]; }
