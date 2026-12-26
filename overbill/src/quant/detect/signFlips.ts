/**
 * Which figures, read with the opposite sign, would close a reconciliation gap to the cent? Exact integers, smallest sets first.
 * The answer is a proposal for a person to check against the bill. Nothing here changes a figure.
 */
export interface SignedFigure { id: string; label: string; /** Signed minor units, as read: a discount is negative. */ amountMinor: bigint }
export interface SignFlipProposal { status: "needs_review"; ids: string[]; labels: string[] }
export interface SignFlipResult {
  /** Every smallest set found, up to `MAX_SETS`. */
  proposals: SignFlipProposal[];
  /** Why the search did not cover everything, so "none found" is never read as "none exists". */
  limit?: "too_many_figures" | "more_flips" | "more_sets";
}

export const MAX_FIGURES = 120;
export const MAX_FLIPS = 6;
export const MAX_SETS = 5;
const MAX_HALF = 100_000; // the largest half-set table built: bounds time and memory however large the bill

const choose = (n: number, k: number) => { let c = 1; for (let i = 1; i <= k; i++) c = (c * (n - i + 1)) / i; return c; };

/** Every ascending set of `k` indices below `n`. */
function each(n: number, k: number, visit: (set: number[]) => void) {
  const set: number[] = [];
  const walk = (from: number) => {
    if (set.length === k) return visit(set);
    for (let i = from; i <= n - (k - set.length); i++) { set.push(i); walk(i + 1); set.pop(); }
  };
  walk(0);
}

/** `residualMinor` = stated total − what the figures come to. */
export function solveSignFlips(figures: readonly SignedFigure[], residualMinor: bigint): SignFlipResult {
  const zero = BigInt(0), two = BigInt(2);
  if (residualMinor === zero || residualMinor % two !== zero) return { proposals: [] }; // flipping moves the sum by an even amount
  const items = figures.filter((f) => f.amountMinor !== zero);
  if (items.length > MAX_FIGURES) return { proposals: [], limit: "too_many_figures" };
  const value = items.map((f) => Number(f.amountMinor)), target = Number(-residualMinor / two); // flipping a set S moves the sum by −2·ΣS
  if (!Number.isSafeInteger(value.reduce((a, v) => a + Math.abs(v), Math.abs(target)))) return { proposals: [], limit: "too_many_figures" };
  const n = items.length, found: number[][] = [];
  let k = 1;
  // Meet in the middle: a set of k is a lower half of floor(k/2) indices and an upper half, matched on their sums.
  for (; k <= Math.min(MAX_FLIPS, n) && !found.length; k++) {
    const low = k >> 1, high = k - low;
    if (choose(n, high) > MAX_HALF) break;
    const bySum = new Map<number, number[][]>();
    each(n, low, (set) => { const s = set.reduce((a, i) => a + value[i], 0); const at = bySum.get(s); if (at) at.push([...set]); else bySum.set(s, [[...set]]); });
    each(n, high, (set) => {
      if (found.length > MAX_SETS) return;
      for (const head of bySum.get(target - set.reduce((a, i) => a + value[i], 0)) ?? []) { if (found.length > MAX_SETS) break; if (!head.length || head[head.length - 1] < set[0]) found.push([...head, ...set]); }
    });
  }
  const limit = found.length > MAX_SETS ? "more_sets" as const : !found.length && k <= n ? "more_flips" as const : undefined;
  return {
    proposals: found.slice(0, MAX_SETS).map((set) => ({ status: "needs_review", ids: set.map((i) => items[i].id), labels: set.map((i) => items[i].label) })),
    ...(limit ? { limit } : {}),
  };
}
