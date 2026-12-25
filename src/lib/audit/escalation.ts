/**
 * When the subset-sum solver is worth running, and how much of it may run. The gate is a set of conditions any answer must meet, so a
 * shut gate can never lose a finding. Bounds are counted in solves, never in wall-clock time: same bill, same answer, on any machine.
 */

/** At most this many solves per document. Each is itself capped at 25 lines and 500,000 cents. */
export const MAX_SOLVES = 64;

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Could two or more of these amounts (whole cents) add up to the target, give or take the tolerance? False is certain; true is "maybe". */
export function canReach(cents: readonly number[], target: number, tolerance: number): boolean {
  const fit = cents.filter((c) => c > 0 && c <= target + tolerance).sort((a, b) => a - b);
  if (fit.length < 2 || fit[0] + fit[1] > target + tolerance) return false;
  if (fit.reduce((a, c) => a + c, 0) < target - tolerance) return false;
  // Every sum of these is a multiple of their common divisor.
  const step = fit.reduce(gcd);
  return Math.floor((target + tolerance) / step) * step >= target - tolerance;
}

/** A counter a caller spends from. False means stop: the caller keeps what it has and claims nothing more. */
export function solveBudget(limit = MAX_SOLVES): () => boolean {
  let left = limit;
  return () => left-- > 0;
}
