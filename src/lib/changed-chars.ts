/** Positions (0-based) at which two account numbers differ, spaces ignored. A longer tail counts. */
export function changedAt(a: string, b: string): Set<number> {
  const x = a.replace(/\s/g, ""), y = b.replace(/\s/g, ""), out = new Set<number>();
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) out.add(i);
  return out;
}

/** The number in blocks of four, each with the position it starts at. */
export function groupsOfFour(value: string): { from: number; text: string }[] {
  const clean = value.replace(/\s/g, "");
  return Array.from({ length: Math.ceil(clean.length / 4) }, (_, i) => ({ from: i * 4, text: clean.slice(i * 4, i * 4 + 4) }));
}
