/**
 * Picks the test cases worth a person's attention: the ones a check is least sure about. `margin` is how far a case sits from
 * the check's decision line, scaled to 0 (on it) … 1 (beyond doubt). Cases are taken closest first, one of each verdict in turn,
 * so the selection never consists of one side of a line only. Deterministic.
 */
export interface Scored<T> { id: string; verdict: string; margin: number; item: T }

export function selectUncertain<T>(cases: readonly Scored<T>[], count: number): Scored<T>[] {
  const queues = new Map<string, Scored<T>[]>();
  for (const c of [...cases].sort((a, b) => a.margin - b.margin || a.id.localeCompare(b.id))) {
    const q = queues.get(c.verdict);
    if (q) q.push(c); else queues.set(c.verdict, [c]);
  }
  const out: Scored<T>[] = [], order = [...queues.values()].sort((a, b) => a[0].margin - b[0].margin || a[0].id.localeCompare(b[0].id));
  for (let i = 0; out.length < Math.min(count, cases.length); i++) for (const q of order) if (q[i] && out.length < count) out.push(q[i]);
  return out;
}

/** Distance of a probability from its threshold, as a share of the room on that side. */
export const probabilityMargin = (p: number, threshold: number): number => Math.min(1, Math.abs(p - threshold) / (p >= threshold ? 1 - threshold || 1 : threshold || 1));
