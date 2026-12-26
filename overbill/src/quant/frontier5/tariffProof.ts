/**
 * Level 13. Can a billed total be produced by the declared rules at all? Every free quantity and fee is an integer variable;
 * the total is non-decreasing in each, so all but the widest are enumerated and the widest is bisected. That is exact: when the
 * answer is "unreachable", the residual witness is the true distance to the nearest total the rules allow. When the search would
 * be too large it says "undetermined" and never guesses. Integer minor units throughout; BigInt for products.
 */
import { canonical, sha256Hex } from "@/lib/state-ledger";

/** Quantities and unit rates are integers in millionths: 1.5 units = 1_500_000; 0.20 per unit = 200_000. */
export interface UsageRule {
  id: string;
  /** Tax band in basis points (2100 = 21%). Components sharing a band are taxed together, rounded half-up once. */
  bandBps: number;
  includedMicro: number;
  /** Cumulative upper limits, counted after the included units. The last tier has no limit. */
  tiers: { upToMicro?: number; rateMicro: number }[];
  quantity: { minMicro: number; maxMicro: number; stepMicro: number };
}
export interface FeeSpec {
  id: string;
  bandBps: number;
  /** Allowed amounts in cents, as inclusive ranges. An optional fee lists [0, 0] as well. */
  ranges: [number, number][];
}
export interface TariffRules { usage: UsageRule[]; fees: FeeSpec[]; /** Most all fees together may be, before tax. */ feeCapCents?: number }

export type Reachability = "reachable" | "within-rounding" | "unreachable" | "undetermined" | "invalid";
export interface Witness { totalCents: number; values: Record<string, number> }
export interface Verdict {
  status: Reachability;
  billedCents: number;
  /** Billed minus the nearest allowed total: positive means billed above what the rules allow. */
  residualCents?: number;
  nearest?: Witness;
  minCents?: number;
  maxCents?: number;
}

const MAX_COMBOS = 200_000, MILLION = BigInt(1_000_000), PER_CENT = BigInt(10_000_000_000);
const int = (v: number) => Number.isSafeInteger(v) && v >= 0;

export function usageCents(r: UsageRule, quantityMicro: number): number {
  let left = BigInt(Math.max(0, quantityMicro - r.includedMicro)), floor = BigInt(0), total = BigInt(0); // total is in 1e-12 currency units
  for (const t of r.tiers) {
    const room = t.upToMicro === undefined ? left : BigInt(t.upToMicro) - floor;
    const size = room < left ? room : left;
    total += size * BigInt(t.rateMicro);
    left -= size;
    if (t.upToMicro !== undefined) floor = BigInt(t.upToMicro);
    if (left <= BigInt(0)) break;
  }
  return Number((total + PER_CENT / BigInt(2)) / PER_CENT);
}

export const grossCents = (netCents: number, bps: number): number => netCents + Number((BigInt(netCents) * BigInt(bps) * BigInt(100) + MILLION / BigInt(2)) / MILLION);

interface Variable { id: string; band: number; fee: boolean; size: number; value: (i: number) => number }

function variables(rules: TariffRules): Variable[] | null {
  const out: Variable[] = [];
  const ids = new Set<string>();
  for (const u of rules.usage) {
    const q = u.quantity;
    if (ids.has(u.id) || !int(u.bandBps) || !int(u.includedMicro) || !int(q.minMicro) || !int(q.maxMicro) || !int(q.stepMicro) || q.maxMicro < q.minMicro) return null;
    if (q.maxMicro > q.minMicro && q.stepMicro === 0) return null;
    let last = 0;
    for (const [n, t] of u.tiers.entries()) {
      if (!int(t.rateMicro) || (t.upToMicro === undefined ? n !== u.tiers.length - 1 : !int(t.upToMicro) || t.upToMicro <= last)) return null;
      if (t.upToMicro !== undefined) last = t.upToMicro;
    }
    if (!u.tiers.length || u.tiers[u.tiers.length - 1].upToMicro !== undefined) return null;
    ids.add(u.id);
    const size = q.maxMicro === q.minMicro ? 1 : Math.floor((q.maxMicro - q.minMicro) / q.stepMicro) + 1;
    out.push({ id: u.id, band: u.bandBps, fee: false, size, value: (i) => usageCents(u, q.minMicro + i * q.stepMicro) });
  }
  for (const f of rules.fees) {
    if (ids.has(f.id) || !int(f.bandBps) || !f.ranges.length || f.ranges.some(([a, b]) => !int(a) || !int(b) || b < a)) return null;
    ids.add(f.id);
    const merged: [number, number][] = [];
    for (const [a, b] of [...f.ranges].sort((x, y) => x[0] - y[0] || x[1] - y[1])) {
      const top = merged[merged.length - 1];
      if (top && a <= top[1] + 1) top[1] = Math.max(top[1], b);
      else merged.push([a, b]);
    }
    const size = merged.reduce((n, [a, b]) => n + b - a + 1, 0);
    out.push({ id: f.id, band: f.bandBps, fee: true, size, value: (i) => { let k = i; for (const [a, b] of merged) { if (k <= b - a) return a + k; k -= b - a + 1; } return merged[merged.length - 1][1]; } });
  }
  if (rules.feeCapCents !== undefined && !int(rules.feeCapCents)) return null;
  return out;
}

/** First index in [0, size) whose key is at least `target`, or `size`. The key must be non-decreasing. */
function lowerBound(size: number, target: number, key: (i: number) => number): number {
  let lo = 0, hi = size;
  while (lo < hi) { const mid = lo + Math.floor((hi - lo) / 2); if (key(mid) < target) lo = mid + 1; else hi = mid; }
  return lo;
}

export function verifyTotal(billedCents: number, rules: TariffRules, toleranceCents = 0): Verdict {
  const all = variables(rules);
  if (!all || !all.length || !int(billedCents) || !int(toleranceCents)) return { status: "invalid", billedCents };
  const widest = all.reduce((best, v) => (v.size > best.size ? v : best), all[0]);
  const rest = all.filter((v) => v !== widest);
  if (rest.reduce((n, v) => n * v.size, 1) > MAX_COMBOS) return { status: "undetermined", billedCents };
  const cap = rules.feeCapCents ?? Number.MAX_SAFE_INTEGER;
  const bands = [...new Set(all.map((v) => v.band))];
  const index = rest.map(() => 0);
  let best: Witness | undefined, min = Infinity, max = -Infinity;
  const gap = (t: number) => Math.abs(billedCents - t);
  for (;;) {
    const fixed = rest.map((v, i) => v.value(index[i]));
    const fees = rest.reduce((n, v, i) => n + (v.fee ? fixed[i] : 0), 0);
    const size = fees > cap ? 0 : widest.fee ? lowerBound(widest.size, cap - fees + 1, widest.value) : widest.size;
    if (size > 0) {
      const total = (x: number) => bands.reduce((sum, b) => sum + grossCents(rest.reduce((n, v, i) => n + (v.band === b ? fixed[i] : 0), widest.band === b ? x : 0), b), 0);
      const at = (i: number) => total(widest.value(i));
      min = Math.min(min, at(0));
      max = Math.max(max, at(size - 1));
      const found = lowerBound(size, billedCents, at);
      for (const i of [found - 1, found]) {
        if (i < 0 || i >= size) continue;
        const t = at(i);
        // Ties go to the total below the bill, so the witness reads as "billed above what is allowed".
        if (!best || gap(t) < gap(best.totalCents) || (gap(t) === gap(best.totalCents) && t < best.totalCents))
          best = { totalCents: t, values: Object.fromEntries([...rest.map((v, j) => [v.id, v.fee ? fixed[j] : rulesQuantity(rules, v.id, index[j])]), [widest.id, widest.fee ? widest.value(i) : rulesQuantity(rules, widest.id, i)]]) };
      }
    }
    let k = 0;
    while (k < rest.length && ++index[k] === rest[k].size) index[k++] = 0;
    if (k === rest.length) break;
  }
  if (!best) return { status: "invalid", billedCents }; // the cap leaves no allowed combination
  const residualCents = billedCents - best.totalCents;
  const status = residualCents === 0 ? "reachable" : Math.abs(residualCents) <= toleranceCents ? "within-rounding" : "unreachable";
  return { status, billedCents, residualCents, nearest: best, minCents: min, maxCents: max };
}

/** The quantity (millionths) behind a usage variable's index. */
function rulesQuantity(rules: TariffRules, id: string, i: number): number {
  const q = rules.usage.find((u) => u.id === id)!.quantity;
  return q.minMicro + i * q.stepMicro;
}

/** The compact record kept with a dispute. `digest` covers every other field, so any later edit shows. */
export interface TariffProof {
  v: 1;
  /** "bill": the whole total, tax included. "tariff-lines": only the lines a declared rule names, before tax. */
  scope: "bill" | "tariff-lines";
  inputs: { billedCents: number; toleranceCents: number; rules: TariffRules };
  status: Reachability;
  residualCents: number;
  nearestCents: number;
  minCents: number;
  maxCents: number;
  digest: string;
}

const digestOf = (p: Omit<TariffProof, "digest">) => sha256Hex(canonical(p));

export function buildProof(scope: TariffProof["scope"], billedCents: number, rules: TariffRules, toleranceCents = 0): TariffProof | null {
  const r = verifyTotal(billedCents, rules, toleranceCents);
  if (r.status === "invalid" || r.status === "undetermined") return null;
  const body: Omit<TariffProof, "digest"> = { v: 1, scope, inputs: { billedCents, toleranceCents, rules }, status: r.status, residualCents: r.residualCents!, nearestCents: r.nearest!.totalCents, minCents: r.minCents!, maxCents: r.maxCents! };
  return { ...body, digest: digestOf(body) };
}

/** True when the digest matches and the rules, run again, give the same answer. Safe on hostile stored data. */
export function verifyProof(p: unknown): p is TariffProof {
  try {
    const x = p as TariffProof;
    if (x.v !== 1 || (x.scope !== "bill" && x.scope !== "tariff-lines")) return false;
    const again = buildProof(x.scope, x.inputs.billedCents, x.inputs.rules, x.inputs.toleranceCents);
    return !!again && canonical(again) === canonical(x);
  } catch { return false; }
}
