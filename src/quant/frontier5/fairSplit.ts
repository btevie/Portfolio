/**
 * Level 15. Splits an integer number of cents in proportion to integer weights. Each share is rounded down, then the leftover cents
 * go to the largest remainders (earlier people first on a tie), so the shares always add up to the total and none is a cent or
 * more from its exact proportion. A negative total (a credit) splits the same way with the sign kept.
 */
export function splitExact(totalCents: number, weights: number[]): number[] | null {
  if (!Number.isSafeInteger(totalCents) || !weights.length || weights.some((w) => !Number.isSafeInteger(w) || w < 0)) return null;
  const sum = weights.reduce((a, w) => a + BigInt(w), BigInt(0));
  if (sum === BigInt(0)) return null;
  const total = BigInt(Math.abs(totalCents));
  const shares = weights.map((w) => (total * BigInt(w)) / sum);
  let left = Number(total - shares.reduce((a, s) => a + s, BigInt(0)));
  const order = weights.map((w, i) => ({ i, r: (total * BigInt(w)) % sum })).sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (let k = 0; left > 0; k++, left--) shares[order[k].i] += BigInt(1);
  return shares.map((s) => (totalCents < 0 && s > BigInt(0) ? -Number(s) : Number(s)));
}
