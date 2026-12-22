/** Multiplicative seasonal baseline from the user's own history. Needs two full years; returns null otherwise. */
export function seasonalExpectation(history: { date: string; total: number }[], date: string): { expected: number; index: number; months: number } | null {
  const byMonth = new Map<string, number>();
  for (const h of history) if (h.total > 0 && h.date < date) byMonth.set(h.date.slice(0, 7), (byMonth.get(h.date.slice(0, 7)) ?? 0) + h.total);
  const rows = [...byMonth].sort(([a], [b]) => a.localeCompare(b));
  const num = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  if (rows.length < 24 || num(rows[rows.length - 1][0]) - num(rows[0][0]) < 23) return null;
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const recent = rows.slice(-12).map(([, v]) => v), level = mean(recent), overall = mean(rows.map(([, v]) => v));
  const same = rows.filter(([m]) => m.slice(5) === date.slice(5, 7)).map(([, v]) => v);
  if (same.length < 2) return null;
  const index = mean(same) / overall;
  return { expected: level * index, index, months: rows.length };
}

/** Each calendar month's usual size against the average month ("01" → 1.18). Null without two full years; months seen once are left out. */
export function seasonalIndices(history: { date: string; total: number }[]): Map<string, number> | null {
  const byMonth = new Map<string, number>();
  for (const h of history) if (h.total > 0) byMonth.set(h.date.slice(0, 7), (byMonth.get(h.date.slice(0, 7)) ?? 0) + h.total);
  if (byMonth.size < 24) return null;
  const overall = [...byMonth.values()].reduce((a, b) => a + b, 0) / byMonth.size;
  const groups = new Map<string, number[]>();
  for (const [m, v] of byMonth) groups.set(m.slice(5), [...(groups.get(m.slice(5)) ?? []), v]);
  return new Map([...groups].filter(([, v]) => v.length >= 2).map(([m, v]) => [m, v.reduce((a, b) => a + b, 0) / v.length / overall]));
}
