/**
 * Fellegi–Sunter record linkage: each field adds log2(m/u) for how far it agrees (negative when it does not), and the total
 * falls in one of three regions. The m and u values are fixed judgements, not estimated from data, so the score is a ranking aid,
 * never a probability, and no region links anything by itself. Money is compared in exact integer minor units.
 */
import { normalizeDescription, normalizeInvoiceNumber } from "../audit/normalize";

/** m: chance of this level when two records are the same thing. u: chance of it when they are not. */
type Levels = Record<string, [m: number, u: number]>;
const AMOUNT: Levels = { exact: [0.9, 0.01], near: [0.07, 0.03], differ: [0.03, 0.96] };
const DATE: Levels = { close: [0.8, 0.1], near: [0.15, 0.2], far: [0.05, 0.7] };
const REF: Levels = { exact: [0.85, 0.001], near: [0.1, 0.005], differ: [0.05, 0.994] };
const CODE: Levels = { exact: [0.95, 0.01], differ: [0.05, 0.99] };
const TEXT: Levels = { high: [0.7, 0.05], some: [0.2, 0.15], none: [0.1, 0.8] };

export const MATCH_AT = 10;
export const NON_MATCH_BELOW = 3;
export type LinkRegion = "match" | "review" | "non_match";
export interface LinkScore { score: number; region: LinkRegion; reasons: string[] }

export interface LinkRecord {
  /** Whole minor units; the sign is ignored. */
  amountMinor?: bigint;
  date?: string;
  ref?: string;
  code?: string;
  text?: string;
}

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const editOne = (a: string, b: string) => {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1);
};
const words = (t: string) => new Set(normalizeDescription(t).split(/\s+/).filter((w) => w.length > 2));

/** A field missing on either side says nothing: it adds no weight. */
export function linkScore(a: LinkRecord, b: LinkRecord): LinkScore {
  let score = 0;
  const reasons: string[] = [];
  const add = (name: string, levels: Levels, level: string) => {
    const [m, u] = levels[level];
    // Each level carries its own m and u, so a disagreeing level comes out negative by itself.
    score += Math.log2(m / u);
    reasons.push(`${name}: ${level}`);
  };
  if (a.amountMinor !== undefined && b.amountMinor !== undefined) {
    const abs = (n: bigint) => (n < BigInt(0) ? -n : n), x = abs(a.amountMinor), y = abs(b.amountMinor);
    add("amount", AMOUNT, x === y ? "exact" : abs(x - y) * BigInt(100) <= (x > y ? x : y) ? "near" : "differ");
  }
  if (a.date && b.date && !Number.isNaN(days(a.date, b.date))) add("date", DATE, days(a.date, b.date) <= 3 ? "close" : days(a.date, b.date) <= 31 ? "near" : "far");
  const ra = a.ref ? normalizeInvoiceNumber(a.ref) : "", rb = b.ref ? normalizeInvoiceNumber(b.ref) : "";
  if (ra && rb) add("reference", REF, ra === rb ? "exact" : ra.length >= 5 && editOne(ra, rb) ? "near" : "differ");
  if (a.code && b.code) add("code", CODE, a.code.toUpperCase() === b.code.toUpperCase() ? "exact" : "differ");
  if (a.text && b.text) {
    const x = words(a.text), y = words(b.text);
    if (x.size && y.size) {
      const share = [...x].filter((w) => y.has(w)).length / Math.min(x.size, y.size);
      add("description", TEXT, share >= 0.6 ? "high" : share > 0 ? "some" : "none");
    }
  }
  return { score, region: score >= MATCH_AT ? "match" : score < NON_MATCH_BELOW ? "non_match" : "review", reasons };
}

/** The best candidate outside the non-match region. A tie for first place is reported as one to review, never a match. */
export function bestLink<T>(a: LinkRecord, candidates: readonly T[], record: (c: T) => LinkRecord): (LinkScore & { item: T }) | null {
  const scored = candidates.map((item) => ({ item, ...linkScore(a, record(item)) })).filter((s) => s.region !== "non_match").sort((x, y) => y.score - x.score);
  if (!scored.length) return null;
  return scored[1] && scored[1].score === scored[0].score ? { ...scored[0], region: "review" } : scored[0];
}
