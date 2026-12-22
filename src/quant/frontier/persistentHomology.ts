/** Vietoris-Rips persistence in dimensions 0 and 1 over Z2. */
import { neumaierSum } from "@/quant/level19/stable";
export type Point = number[];
export interface Pair { birth: number; death: number }
export interface Edge { a: number; b: number; w: number }
export interface Triangle { edges: [number, number, number]; w: number }

const dist = (p: Point, q: Point) => Math.hypot(...p.map((x, i) => x - q[i]));

export function rips(points: Point[]): { edges: Edge[]; triangles: Triangle[] } {
  const edges: Edge[] = [];
  for (let a = 0; a < points.length; a++) for (let b = a + 1; b < points.length; b++) edges.push({ a, b, w: dist(points[a], points[b]) });
  edges.sort((x, y) => x.w - y.w || x.a - y.a || x.b - y.b);
  const at = new Map(edges.map((e, i) => [`${e.a}:${e.b}`, i]));
  const triangles: Triangle[] = [];
  for (let a = 0; a < points.length; a++) for (let b = a + 1; b < points.length; b++) for (let c = b + 1; c < points.length; c++) {
    const ids = [at.get(`${a}:${b}`)!, at.get(`${a}:${c}`)!, at.get(`${b}:${c}`)!].sort((x, y) => x - y) as [number, number, number];
    triangles.push({ edges: ids, w: edges[ids[2]].w });
  }
  triangles.sort((x, y) => x.edges[2] - y.edges[2] || x.edges[1] - y.edges[1] || x.edges[0] - y.edges[0]);
  return { edges, triangles };
}

/** Symmetric difference of two ascending lists: addition of columns over Z2. */
export function addZ2(a: number[], b: number[]): number[] {
  const out: number[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (j >= b.length || a[i] < b[j]) out.push(a[i++]);
    else if (i >= a.length || b[j] < a[i]) out.push(b[j++]);
    else { i++; j++; }
  }
  return out;
}
export const boundary1 = (edges: Edge[], chain: number[]) => chain.reduce<number[]>((s, e) => addZ2(s, [edges[e].a, edges[e].b]), []);

export function persistence(points: Point[]): { h0: Pair[]; h1: Pair[] } {
  const { edges, triangles } = rips(points);
  const parent = points.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const h0: Pair[] = [];
  let cycles = 0;
  for (const e of edges) {
    const a = find(e.a), b = find(e.b);
    if (a === b) { cycles++; continue; }
    parent[a] = b;
    h0.push({ birth: 0, death: e.w });
  }
  if (points.length) h0.push({ birth: 0, death: Infinity });
  const pivot = new Map<number, number[]>();
  const h1: Pair[] = [];
  for (const t of triangles) {
    if (pivot.size === cycles) break; // every cycle is already filled
    let col: number[] = t.edges;
    while (col.length && pivot.has(col[col.length - 1])) col = addZ2(col, pivot.get(col[col.length - 1])!);
    if (!col.length) continue;
    const low = col[col.length - 1];
    pivot.set(low, col);
    if (t.w - edges[low].w > 1e-9) h1.push({ birth: edges[low].w, death: t.w });
  }
  return { h0, h1: h1.sort((a, b) => b.death - b.birth - (a.death - a.birth)) };
}

/** First persistence landscape at t. */
export const landscape = (pairs: Pair[], t: number) => pairs.reduce((m, p) => Math.max(m, Math.min(t - p.birth, p.death - t)), 0);

/** Bottleneck distance between finite diagrams; unmatched points go to the diagonal. */
export function bottleneck(x: Pair[], y: Pair[]): number {
  const a = x.filter((p) => Number.isFinite(p.death)), b = y.filter((p) => Number.isFinite(p.death));
  const n = a.length + b.length;
  if (!n) return 0;
  const half = (p: Pair) => (p.death - p.birth) / 2;
  const cost = (i: number, j: number) => {
    if (i < a.length && j < b.length) return Math.max(Math.abs(a[i].birth - b[j].birth), Math.abs(a[i].death - b[j].death));
    if (i < a.length) return j - b.length === i ? half(a[i]) : Infinity;
    if (j < b.length) return i - a.length === j ? half(b[j]) : Infinity;
    return 0;
  };
  const fits = (d: number) => {
    const owner = Array<number>(n).fill(-1);
    const place = (i: number, seen: boolean[]): boolean => {
      for (let j = 0; j < n; j++) if (!seen[j] && cost(i, j) <= d + 1e-12) { seen[j] = true; if (owner[j] < 0 || place(owner[j], seen)) { owner[j] = i; return true; } }
      return false;
    };
    return Array.from({ length: n }, (_, i) => i).every((i) => place(i, Array<boolean>(n).fill(false)));
  };
  const options = [...new Set(Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => cost(i, j))).flat().filter(Number.isFinite))].sort((p, q) => p - q);
  let lo = 0, hi = options.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (fits(options[mid])) hi = mid; else lo = mid + 1; }
  return options[lo];
}

export interface Bill { amount: number; date: string; taxRatio: number }

/** (log amount, days since the previous bill, tax share), each divided by its range with a floor so noise is not blown up. */
export function cloud(bills: Bill[], max = 40): Point[] {
  const s = [...bills].filter((b) => b.amount > 0).sort((a, b) => a.date.localeCompare(b.date));
  const raw = s.slice(1).map((b, i) => [Math.log(b.amount), Math.max(0, (Date.parse(b.date) - Date.parse(s[i].date)) / 86_400_000) || 0, b.taxRatio]).slice(-max);
  const scale = [0.25, 14, 0.05].map((floor, k) => Math.max(floor, Math.max(...raw.map((p) => p[k])) - Math.min(...raw.map((p) => p[k]))));
  return raw.map((p) => p.map((v, k) => v / scale[k]));
}

export interface Split { dates: string[]; amounts: number[]; total: number }
/** Bills each under the approval limit, within `days` of each other, that together reach it. Returns the largest such run containing `focus`. */
export function splitBelowLimit(bills: Bill[], limit: number, focus: Bill, days = 14): Split | null {
  if (!(limit > 0)) return null;
  const under = bills.filter((b) => b.amount > 0 && b.amount < limit).sort((a, b) => a.date.localeCompare(b.date));
  let best: Split | null = null;
  under.forEach((start, i) => {
    const run = under.slice(i).filter((b) => Date.parse(b.date) - Date.parse(start.date) <= days * 86_400_000);
    const total = neumaierSum(run.map((b) => b.amount));
    if (run.length >= 2 && total >= limit && run.includes(focus) && (!best || total > best.total)) best = { dates: run.map((b) => b.date), amounts: run.map((b) => b.amount), total };
  });
  return best;
}
