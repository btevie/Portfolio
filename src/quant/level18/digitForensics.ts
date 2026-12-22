/**
 * Level 18: first-two-digit (10–99) and trailing-digit screens, measured as the distance between the observed and expected
 * cumulative distributions (Kolmogorov–Smirnov D and Kuiper V). Input is whole minor units. Pure.
 *
 * The limits are the continuous-data 5% values (Stephens), which are conservative for digits. A screen is only ever a prompt to look.
 */
export const KS_CRIT = 1.358, KUIPER_CRIT = 1.747;
/** Below `report` amounts nothing is computed; below `test` the distances are shown but never flagged. */
export const LIMITS = { firstTwo: { report: 50, test: 300 }, lastDigit: { report: 50, test: 200 }, cents: { report: 100, test: 500 } } as const;
/** Repeated subscription prices are not independent draws: a flag also needs this many different amounts (first two digits, cents). */
export const MIN_DISTINCT = 100;

export type Status = "insufficient" | "indicative" | "testable";
export interface DigitScreen {
  n: number; distinct: number; status: Status; needed: number;
  /** Null when the sample is too small to compute anything useful. */
  ks: number | null; kuiper: number | null;
  /** Smallest K-S distance this sample size could tell apart from chance. */
  ksLimit: number | null; kuiperLimit: number | null;
  flag: boolean;
}

export function cdfDistance(counts: number[], expected: number[]): { ks: number; kuiper: number } {
  const n = counts.reduce((a, b) => a + b, 0);
  let seen = 0, want = 0, plus = 0, minus = 0;
  for (let i = 0; i < counts.length; i++) {
    seen += counts[i]; want += expected[i];
    const d = (n ? seen / n : 0) - want;
    plus = Math.max(plus, d); minus = Math.max(minus, -d);
  }
  return { ks: Math.max(plus, minus), kuiper: plus + minus };
}

function screen(amounts: number[], binOf: (v: number) => number, expected: number[], limit: { report: number; test: number }, minDistinct: number): DigitScreen {
  const n = amounts.length, distinct = new Set(amounts).size;
  const base = { n, distinct, needed: limit.test };
  if (n < limit.report) return { ...base, status: "insufficient", ks: null, kuiper: null, ksLimit: null, kuiperLimit: null, flag: false };
  const counts = new Array<number>(expected.length).fill(0);
  for (const v of amounts) counts[binOf(v)]++;
  const { ks, kuiper } = cdfDistance(counts, expected), root = Math.sqrt(n);
  const ksLimit = KS_CRIT / (root + 0.12 + 0.11 / root), kuiperLimit = KUIPER_CRIT / (root + 0.155 + 0.24 / root);
  const status: Status = n >= limit.test && distinct >= minDistinct ? "testable" : "indicative";
  return { ...base, status, ks, kuiper, ksLimit, kuiperLimit, flag: status === "testable" && (ks > ksLimit || kuiper > kuiperLimit) };
}

/** Benford's expected share of each leading pair 10..99. */
const BENFORD_TWO = Array.from({ length: 90 }, (_, i) => Math.log10(1 + 1 / (i + 10)));
const uniform = (k: number) => new Array<number>(k).fill(1 / k);

export interface DigitForensics { firstTwo: DigitScreen; lastDigit: DigitScreen | null; cents: DigitScreen | null; /** Share of amounts that are whole units (".00"). */ roundShare: number | null }

/** `decimals` is the currency's minor-unit count: trailing-cent screens only make sense for two. */
export function digitForensics(minorUnits: number[], decimals = 2): DigitForensics {
  const all = minorUnits.map(Math.abs).filter((v) => Number.isSafeInteger(v) && v > 0);
  const two = all.filter((v) => v >= 10), cents = decimals === 2;
  return {
    firstTwo: screen(two, (v) => Number(String(v).slice(0, 2)) - 10, BENFORD_TWO, LIMITS.firstTwo, MIN_DISTINCT),
    lastDigit: cents ? screen(all, (v) => v % 10, uniform(10), LIMITS.lastDigit, 20) : null,
    cents: cents ? screen(all, (v) => v % 100, uniform(100), LIMITS.cents, MIN_DISTINCT) : null,
    roundShare: cents && all.length >= LIMITS.lastDigit.report ? all.filter((v) => v % 100 === 0).length / all.length : null,
  };
}
