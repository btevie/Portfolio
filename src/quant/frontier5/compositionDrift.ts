/**
 * Level 14. What a bill is made of, compared with the one before it. Jensen–Shannon divergence on the category shares finds money
 * moving between categories while the total stays put; a description-length score finds lines whose wording changed while the
 * money did not. Amounts are integer cents; shares and divergence are statistics and never become money.
 */
import { normalizeDescription } from "@/lib/audit/normalize";

export const CATEGORIES = ["goods", "fees", "surcharges", "tax"] as const;
export type Category = (typeof CATEGORIES)[number];
export type Shares = Record<Category, number>;
export interface DriftLine { description: string; cents: number; kind: "item" | "fee"; unitCents?: number; quantity?: string }

const SURCHARGE = /surcharge|toeslag|supplement|levy|heffing|fuel|brandstof|service charge/i;
export const categoryOf = (l: DriftLine): Category => (SURCHARGE.test(l.description) ? "surcharges" : l.kind === "fee" ? "fees" : "goods");

/** Cents per category. Negative lines are credits and discounts, which have no share of what was charged. */
export function categoryCents(lines: DriftLine[], taxCents: number): Shares {
  const out: Shares = { goods: 0, fees: 0, surcharges: 0, tax: Math.max(0, taxCents) };
  for (const l of lines) if (l.cents > 0) out[categoryOf(l)] += l.cents;
  return out;
}

/** Symmetric, in bits, between 0 (same shares) and 1 (nothing in common). Null when either side has nothing to share out. */
export function jensenShannon(a: number[], b: number[]): number | null {
  const n = Math.max(a.length, b.length), sa = a.reduce((x, y) => x + y, 0), sb = b.reduce((x, y) => x + y, 0);
  if (!(sa > 0 && sb > 0) || a.some((v) => v < 0) || b.some((v) => v < 0)) return null;
  let d = 0;
  for (let i = 0; i < n; i++) {
    const p = (a[i] ?? 0) / sa, q = (b[i] ?? 0) / sb, m = (p + q) / 2;
    if (p > 0) d += 0.5 * p * Math.log2(p / m);
    if (q > 0) d += 0.5 * q * Math.log2(q / m);
  }
  return Math.min(1, Math.max(0, d));
}

export const FLAT_TOTAL_BPS = 300, MOVED_BPS = 200, JSD_BITS = 0.002;

export function compositionShift(prev: Shares, curr: Shares, prevTotalCents: number, currTotalCents: number) {
  const jsd = jensenShannon(CATEGORIES.map((c) => prev[c]), CATEGORIES.map((c) => curr[c]));
  if (jsd === null || !(prevTotalCents > 0)) return null;
  const sum = (s: Shares) => CATEGORIES.reduce((n, c) => n + s[c], 0);
  const bps = (s: Shares, c: Category) => Math.round((s[c] * 10_000) / sum(s));
  const moves = CATEGORIES.map((category) => ({ category, fromBps: bps(prev, category), toBps: bps(curr, category) }))
    .sort((a, b) => Math.abs(b.toBps - b.fromBps) - Math.abs(a.toBps - a.fromBps));
  const totalChangeBps = Math.round(((currTotalCents - prevTotalCents) * 10_000) / prevTotalCents);
  const shifted = jsd >= JSD_BITS && Math.abs(moves[0].toBps - moves[0].fromBps) >= MOVED_BPS;
  return { jsd, moves, totalChangeBps, shifted, silent: shifted && Math.abs(totalChangeBps) <= FLAT_TOTAL_BPS };
}

const MONTHS = /\b(?:jan(?:uary|uari)?|feb(?:ruary|ruari)?|mar(?:ch)?|maart|apr(?:il)?|may|mei|june?|juni|july?|juli|aug(?:ust|ustus)?|sep(?:t|tember)?|o[ck]t(?:ober)?|nov(?:ember)?|dec(?:ember)?|q[1-4])\b/g;
/** The wording with months and dates taken out, so "Plan November" and "Plan December" are the same line. */
const key = (d: string) => {
  const n = normalizeDescription(d);
  return n.replace(MONTHS, " ").replace(/\b(?:20\d\d|\d{1,2})\b/g, " ").replace(/\s+/g, " ").trim() || n;
};

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

const VAGUE = /^(?:misc|miscellaneous|other|adjustment|sundr|diversen|overig|service|charge|fee|item|kosten)\b/;
const vague = (name: string) => VAGUE.test(name) || name.length <= 4 || name.replace(/[^\p{L}]/gu, "").length * 2 < name.replace(/\s/g, "").length;

export interface Renamed { from: string; to: string; cents: number; vaguer: boolean }
/**
 * `score` is how much of the new wording cannot be copied from the old bill: 0 when nothing needs describing again, 1 when all of
 * it does. A line counts as renamed when it replaces one with the same amount, or the same unit price and quantity.
 */
export function structuralDiff(prevLines: DriftLine[], currLines: DriftLine[]) {
  const shape = (l: DriftLine) => ({ ...l, key: key(l.description).slice(0, 120) });
  const prev = prevLines.slice(0, 200).map(shape), curr = currLines.slice(0, 200).map(shape);
  const left = [...prev];
  // Two earlier lines can share a wording: the one with the matching figures is taken first.
  const fresh = curr.filter((c) => { let i = left.findIndex((p) => p.key === c.key && (p.cents === c.cents || p.unitCents === c.unitCents)); if (i < 0) i = left.findIndex((p) => p.key === c.key); if (i >= 0) left.splice(i, 1); return i < 0; });
  let cost = 0;
  const length = curr.reduce((n, c) => n + c.key.length, 0);
  for (const c of fresh) cost += prev.reduce((best, p) => Math.min(best, editDistance(c.key, p.key)), c.key.length);
  const same = (p: DriftLine, c: DriftLine) => p.cents === c.cents || (!!p.unitCents && p.unitCents === c.unitCents && p.quantity === c.quantity);
  const pairs = fresh.flatMap((c, ci) => left.map((p, pi) => ({ c, p, ci, pi, d: editDistance(c.key, p.key) / Math.max(c.key.length, p.key.length, 1) })))
    .filter((x) => x.p.kind === x.c.kind && same(x.p, x.c)).sort((a, b) => a.d - b.d || a.ci - b.ci || a.pi - b.pi);
  const usedC = new Set<number>(), usedP = new Set<number>(), renamed: Renamed[] = [];
  for (const x of pairs) {
    if (usedC.has(x.ci) || usedP.has(x.pi)) continue;
    usedC.add(x.ci); usedP.add(x.pi);
    renamed.push({ from: x.p.description, to: x.c.description, cents: x.c.cents, vaguer: vague(x.c.key) && !vague(x.p.key) });
  }
  return {
    score: length ? Math.min(1, cost / length) : 0,
    renamed,
    added: fresh.filter((_, i) => !usedC.has(i)).map((l) => l.description),
    removed: left.filter((_, i) => !usedP.has(i)).map((l) => l.description),
  };
}
