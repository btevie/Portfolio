/** Combinatorial Hodge decomposition of money flows on a graph: y = gradient + curl + harmonic, mutually orthogonal. */
export interface Flow { from: string; to: string; amount: number }
export interface Complex { nodes: string[]; edges: [number, number][]; triangles: [number, number, number][]; y: number[]; B1: number[][]; B2: number[][] }

export function buildComplex(flows: Flow[]): Complex {
  const nodes = [...new Set(flows.flatMap((f) => [f.from, f.to]))].sort();
  const sum = new Map<string, number>();
  for (const f of flows) {
    const a = nodes.indexOf(f.from), b = nodes.indexOf(f.to);
    if (a === b) continue;
    const key = `${Math.min(a, b)}:${Math.max(a, b)}`;
    sum.set(key, (sum.get(key) ?? 0) + (a < b ? f.amount : -f.amount)); // edges point from the lower index to the higher
  }
  const edges = [...sum.keys()].map((k) => k.split(":").map(Number) as [number, number]).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const y = edges.map(([a, b]) => sum.get(`${a}:${b}`)!);
  const index = new Map(edges.map(([a, b], i) => [`${a}:${b}`, i]));
  const triangles: [number, number, number][] = [];
  for (const [a, b] of edges) for (let c = b + 1; c < nodes.length; c++) if (index.has(`${a}:${c}`) && index.has(`${b}:${c}`)) triangles.push([a, b, c]);
  const B1 = nodes.map((_, n) => edges.map(([a, b]) => (n === b ? 1 : n === a ? -1 : 0)));
  const B2 = edges.map(() => triangles.map(() => 0));
  triangles.forEach(([a, b, c], t) => { B2[index.get(`${b}:${c}`)!][t] = 1; B2[index.get(`${a}:${c}`)!][t] = -1; B2[index.get(`${a}:${b}`)!][t] = 1; });
  return { nodes, edges, triangles, y, B1, B2 };
}

export const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
export const mul = (A: number[][], x: number[]) => A.map((row) => dot(row, x));
export const mulT = (A: number[][], x: number[], cols: number) => Array.from({ length: cols }, (_, j) => A.reduce((s, row, i) => s + row[j] * x[i], 0));

/** Conjugate gradient for a symmetric positive semi-definite system whose right-hand side lies in its range. */
export function conjugateGradient(apply: (x: number[]) => number[], rhs: number[], tol = 1e-12): number[] {
  const x = rhs.map(() => 0);
  let r = [...rhs], p = [...rhs], rr = dot(r, r);
  const stop = tol * tol * Math.max(1, rr);
  for (let i = 0; i < 4 * rhs.length + 20 && rr > stop; i++) {
    const Ap = apply(p), den = dot(p, Ap);
    if (den <= 0) break;
    const a = rr / den;
    p.forEach((v, j) => (x[j] += a * v));
    r = r.map((v, j) => v - a * Ap[j]);
    const next = dot(r, r);
    p = r.map((v, j) => v + (next / rr) * p[j]);
    rr = next;
  }
  return x;
}

export interface Hodge { gradient: number[]; curl: number[]; harmonic: number[]; energy: { gradient: number; curl: number; harmonic: number }; loopShare: number }

export function decompose(c: Complex): Hodge {
  const E = c.edges.length, T = c.triangles.length;
  const phi = conjugateGradient((x) => mul(c.B1, mulT(c.B1, x, E)), mul(c.B1, c.y));
  const gradient = mulT(c.B1, phi, E);
  const psi = T ? conjugateGradient((x) => mulT(c.B2, mul(c.B2, x), T), mulT(c.B2, c.y, T)) : [];
  const curl = T ? mul(c.B2, psi) : c.y.map(() => 0);
  const harmonic = c.y.map((v, i) => v - gradient[i] - curl[i]);
  const energy = { gradient: dot(gradient, gradient), curl: dot(curl, curl), harmonic: dot(harmonic, harmonic) };
  const total = dot(c.y, c.y);
  return { gradient, curl, harmonic, energy, loopShare: total > 0 ? (energy.curl + energy.harmonic) / total : 0 };
}
