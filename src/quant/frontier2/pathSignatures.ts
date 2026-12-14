/** Truncated (level 3) Chen signatures of piecewise-linear paths. Tensors are flat, row-major arrays. */
export interface Signature { d: number; s1: number[]; s2: number[]; s3: number[] }
export type Path = number[][];

const outer = (a: number[], b: number[]) => a.flatMap((x) => b.map((y) => x * y));
const add = (...v: number[][]) => v[0].map((_, i) => v.reduce((s, x) => s + x[i], 0));
const scale = (v: number[], k: number) => v.map((x) => x * k);

export const identity = (d: number): Signature => ({ d, s1: Array(d).fill(0), s2: Array(d * d).fill(0), s3: Array(d ** 3).fill(0) });
/** A straight segment's signature is the tensor exponential of its increment. */
export function segment(delta: number[]): Signature {
  const two = outer(delta, delta);
  return { d: delta.length, s1: [...delta], s2: scale(two, 1 / 2), s3: scale(outer(two, delta), 1 / 6) };
}
/** Chen's identity: the signature of a concatenation is the truncated tensor product. */
export const chen = (a: Signature, b: Signature): Signature => ({ d: a.d, s1: add(a.s1, b.s1), s2: add(a.s2, b.s2, outer(a.s1, b.s1)), s3: add(a.s3, b.s3, outer(a.s2, b.s1), outer(a.s1, b.s2)) });
export const signature = (path: Path): Signature => path.slice(1).reduce((s, p, n) => chen(s, segment(p.map((x, i) => x - path[n][i]))), identity(path[0].length));

export function logSignature(s: Signature): Signature {
  const two = outer(s.s1, s.s1);
  return { d: s.d, s1: [...s.s1], s2: add(s.s2, scale(two, -1 / 2)), s3: add(s.s3, scale(add(outer(s.s1, s.s2), outer(s.s2, s.s1)), -1 / 2), scale(outer(two, s.s1), 1 / 3)) };
}
export const levyArea = (s: Signature): number[][] => Array.from({ length: s.d }, (_, i) => Array.from({ length: s.d }, (__, j) => (s.s2[i * s.d + j] - s.s2[j * s.d + i]) / 2));

/**
 * Lévy area of (x, y) over its largest possible value, so in [-1, 1]. Positive: x tends to move first and y follows.
 * Null when either series never moves.
 */
export function leadLag(x: number[], y: number[]): number | null {
  const travel = (v: number[]) => v.slice(1).reduce((s, u, i) => s + Math.abs(u - v[i]), 0);
  const max = (travel(x) * travel(y)) / 2;
  return max > 1e-12 ? levyArea(signature(x.map((u, i) => [u, y[i]])))[0][1] / max : null;
}

const features = (s: Signature) => [...s.s1, ...s.s2, ...s.s3];
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
/** Inner product in the truncated tensor algebra, level 0 included. */
export const signatureKernel = (a: Signature, b: Signature) => 1 + dot(features(a), features(b));
const cross = (x: Signature[], y: Signature[]) => x.reduce((s, a) => s + y.reduce((t, b) => t + signatureKernel(a, b), 0), 0) / (x.length * y.length);
/** MMD between two sets of paths under the truncated signature kernel (the V-statistic, so never negative). */
export const signatureMmd = (x: Signature[], y: Signature[]) => Math.sqrt(Math.max(0, cross(x, x) + cross(y, y) - 2 * cross(x, y)));
