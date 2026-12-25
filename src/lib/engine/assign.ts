/**
 * Matches the lines of one document against the entries of another (EOB, statement, ledger) at minimum total cost.
 *   1. Equal amounts are paired first: as many pairs as possible, then the closest dates (Hungarian algorithm).
 *   2. A leftover that several leftovers on the other side (up to six) add up to exactly is reported as a split.
 *   3. What remains is paired where amounts differ only if that is cheaper than leaving both unmatched (the slack cost).
 * The result does not depend on the order of the rows. All amounts are integer minor units.
 */
export interface MatchItem { id: string; minor: number; /** YYYY-MM-DD */ date?: string; /** A code or reference: two different keys never match. */ key?: string }
export interface Pair { left: string; right: string; /** right - left, minor units. */ diff: number }
export interface Split { side: "left" | "right"; /** The single row on `side`. */ one: string; /** Rows on the other side that add up to it. */ parts: string[]; /** More than one set of rows adds up, so none can be singled out. */ ambiguous: boolean }
export interface Matching { pairs: Pair[]; splits: Split[]; unmatchedLeft: string[]; unmatchedRight: string[] }

/** Past this many rows on a side of one block the cubic matching gives way to first-fit in sorted order. */
export const MAX_BLOCK = 200;
/** Amounts beyond this are left unmatched: costs built from them would no longer be exact. */
const MAX_MINOR = 1e11;
const FORBIDDEN = 1e15;

/** Minimum-cost perfect matching on a square matrix (Hungarian, O(n³)). Returns the column taken by each row. */
export function hungarian(cost: readonly (readonly number[])[]): number[] {
  const n = cost.length, u = new Array<number>(n + 1).fill(0), v = new Array<number>(n + 1).fill(0), p = new Array<number>(n + 1).fill(0), way = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const min = new Array<number>(n + 1).fill(Infinity), used = new Array<boolean>(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const c = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (c < min[j]) { min[j] = c; way[j] = j0; }
        if (min[j] < delta) { delta = min[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) { if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else min[j] -= delta; }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const out = new Array<number>(n).fill(-1);
  for (let j = 1; j <= n; j++) if (p[j]) out[p[j] - 1] = j - 1;
  return out;
}

/** Each row may stay unmatched at its slack cost. `cost` is null for pairs that may not be made. */
function assignWithSlack(L: MatchItem[], R: MatchItem[], cost: (l: MatchItem, r: MatchItem) => number | null, slack: (x: MatchItem) => number): [number, number][] {
  const n = L.length, m = R.length;
  if (!n || !m) return [];
  if (n > MAX_BLOCK || m > MAX_BLOCK) {
    const used = new Set<number>();
    const out: [number, number][] = [], done = new Set<number>();
    // Rows with the same reference pair up first, so a row without one cannot take a partner another row needs.
    for (const exact of [true, false]) L.forEach((l, i) => {
      if (done.has(i)) return;
      const j = R.findIndex((r, k) => !used.has(k) && (!exact || (!!l.key && l.key === r.key)) && cost(l, r) !== null);
      if (j >= 0) { used.add(j); done.add(i); out.push([i, j]); }
    });
    return out;
  }
  const square = Array.from({ length: n + m }, (_, i) => Array.from({ length: n + m }, (_, j) => {
    if (i < n && j < m) return cost(L[i], R[j]) ?? FORBIDDEN;
    if (i < n) return j - m === i ? slack(L[i]) : FORBIDDEN;
    if (j < m) return i - n === j ? slack(R[j]) : FORBIDDEN;
    return 0;
  }));
  return hungarian(square).flatMap((j, i): [number, number][] => (i < n && j < m && square[i][j] < FORBIDDEN ? [[i, j]] : []));
}

const dayNumber = (d?: string) => { const t = d ? Date.parse(d) : NaN; return Number.isFinite(t) ? Math.round(t / 86_400_000) : null; };
const dateGap = (a: MatchItem, b: MatchItem) => { const x = dayNumber(a.date), y = dayNumber(b.date); return x === null || y === null ? 0 : Math.min(3650, Math.abs(x - y)); };
const sameKey = (a: MatchItem, b: MatchItem) => !a.key || !b.key || a.key === b.key;
const order = (a: MatchItem, b: MatchItem) => a.minor - b.minor || (a.date ?? "").localeCompare(b.date ?? "") || (a.key ?? "").localeCompare(b.key ?? "") || a.id.localeCompare(b.id);

const MAX_PARTS = 6;
/** Up to two different sets of 2 or more rows that add up to `target`. */
function subsets(target: number, rows: MatchItem[]): MatchItem[][] {
  const found: MatchItem[][] = [];
  // Instalments run to half a dozen; that many is only searched while the rows to choose from are few.
  const most = rows.length <= 20 ? MAX_PARTS : 3;
  const walk = (from: number, sum: number, take: MatchItem[]) => {
    if (take.length >= 2 && sum === target) { found.push(take); return; }
    if (take.length === most) return;
    for (let i = from; i < rows.length && found.length < 2; i++) walk(i + 1, sum + rows[i].minor, [...take, rows[i]]);
  };
  walk(0, 0, []);
  return found;
}

export function matchItems(left: readonly MatchItem[], right: readonly MatchItem[], allowed: (l: MatchItem, r: MatchItem) => boolean = () => true): Matching {
  const out: Matching = { pairs: [], splits: [], unmatchedLeft: [], unmatchedRight: [] };
  const usable = (x: MatchItem) => Number.isSafeInteger(x.minor) && Math.abs(x.minor) <= MAX_MINOR;
  let L = left.filter(usable).sort(order), R = right.filter(usable).sort(order);
  const can = (l: MatchItem, r: MatchItem) => sameKey(l, r) && allowed(l, r);
  /** Matches block by block (rows that could ever pair share a block), so a long document costs no more than its blocks. */
  const pass = (block: (x: MatchItem) => string | undefined, cost: (l: MatchItem, r: MatchItem) => number | null, slack: (x: MatchItem) => number) => {
    const blocks = new Map<string, [MatchItem[], MatchItem[]]>();
    [L, R].forEach((rows, side) => { for (const x of rows) { const k = block(x); if (k === undefined) continue; const b = blocks.get(k) ?? [[], []]; b[side].push(x); blocks.set(k, b); } });
    const done = new Set<MatchItem>();
    for (const [a, b] of blocks.values()) for (const [i, j] of assignWithSlack(a, b, cost, slack)) { out.pairs.push({ left: a[i].id, right: b[j].id, diff: b[j].minor - a[i].minor }); done.add(a[i]); done.add(b[j]); }
    L = L.filter((x) => !done.has(x)); R = R.filter((x) => !done.has(x));
  };
  // Exact amounts: the slack dwarfs any date cost, so the number of pairs is maximised first.
  pass((x) => String(x.minor), (l, r) => (can(l, r) ? dateGap(l, r) : null), () => 1e7);

  for (const side of ["left", "right"] as const) {
    for (const one of [...(side === "left" ? L : R)]) {
      // Earlier splits may have taken this row. Only the 60 rows nearest in date are searched.
      if (!(side === "left" ? L : R).includes(one)) continue;
      const pool = (side === "left" ? R : L).filter((x) => (side === "left" ? can(one, x) : can(x, one)) && Math.sign(x.minor) === Math.sign(one.minor) && Math.abs(x.minor) < Math.abs(one.minor))
        .sort((a, b) => dateGap(one, a) - dateGap(one, b) || order(a, b)).slice(0, 60).sort(order);
      const sets = subsets(one.minor, pool);
      if (!sets.length) continue;
      const ambiguous = sets.length > 1;
      out.splits.push({ side, one: one.id, parts: sets[0].map((x) => x.id), ambiguous });
      if (ambiguous) continue;
      const used = new Set(sets[0]);
      L = L.filter((x) => x !== one && !used.has(x)); R = R.filter((x) => x !== one && !used.has(x));
    }
  }
  // Differing amounts, only between rows with the same code: the code settles that they belong together, the closest amounts first.
  pass((x) => x.key || undefined, (l, r) => (can(l, r) ? Math.min(1e9, Math.abs(l.minor - r.minor)) * 1000 + dateGap(l, r) : null), () => 1e13);
  const paired = new Set([...out.pairs.map((p) => p.left), ...out.splits.filter((x) => !x.ambiguous).flatMap((x) => (x.side === "left" ? [x.one] : x.parts))]);
  const pairedRight = new Set([...out.pairs.map((p) => p.right), ...out.splits.filter((x) => !x.ambiguous).flatMap((x) => (x.side === "right" ? [x.one] : x.parts))]);
  out.unmatchedLeft = [...left].sort(order).filter((x) => !paired.has(x.id)).map((x) => x.id);
  out.unmatchedRight = [...right].sort(order).filter((x) => !pairedRight.has(x.id)).map((x) => x.id);
  return out;
}
