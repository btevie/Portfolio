/**
 * A shadow ledger: the disputed amount worked out under every reading a doubtful figure allows, without touching the saved bill.
 * The answer is one figure only when nothing is in doubt; otherwise a lowest and highest amount, or nothing at all.
 * Integer minor units (BigInt) throughout.
 */
export interface Ambiguity<T> {
  /** What is in doubt, in plain words. */
  reason: string;
  /** The possible readings, each a copy of the input. Null: no candidate value exists, so nothing can be bounded. */
  readings: ((x: T) => T)[] | null;
}
export type DisputeInterval =
  | { kind: "point"; minor: bigint }
  | { kind: "range"; minMinor: bigint; maxMinor: bigint; reasons: string[] }
  | { kind: "withheld"; reasons: string[] };

/** More combinations than this are not enumerated: the amount is withheld rather than sampled. */
export const MAX_READINGS = 64;

export function shadowInterval<T>(base: T, ambiguities: Ambiguity<T>[], claim: (x: T) => bigint): DisputeInterval {
  if (!ambiguities.length) return { kind: "point", minor: claim(base) };
  const reasons = ambiguities.map((a) => a.reason);
  if (ambiguities.some((a) => !a.readings?.length) || ambiguities.reduce((n, a) => n * a.readings!.length, 1) > MAX_READINGS) return { kind: "withheld", reasons };
  const worlds = ambiguities.reduce<T[]>((xs, a) => xs.flatMap((x) => a.readings!.map((r) => r(x))), [base]);
  const amounts = worlds.map(claim);
  return { kind: "range", minMinor: amounts.reduce((a, b) => (b < a ? b : a)), maxMinor: amounts.reduce((a, b) => (b > a ? b : a)), reasons };
}
