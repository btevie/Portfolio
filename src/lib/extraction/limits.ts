/**
 * Hard input limits applied before any regex runs. A real bill has short lines; a hostile one can put 100,000 characters on a
 * single line to make a pattern backtrack. Capping line length and total size keeps every pattern's worst case small and bounded.
 */
export const MAX_INPUT_CHARS = 200_000;
export const MAX_LINE_CHARS = 1_000;

export function clipLines(text: string): string {
  const t = text.length > MAX_INPUT_CHARS ? text.slice(0, MAX_INPUT_CHARS) : text;
  if (t.length <= MAX_LINE_CHARS) return t;
  const lines = t.split("\n");
  let long = false;
  for (const l of lines) if (l.length > MAX_LINE_CHARS) { long = true; break; }
  return long ? lines.map((l) => (l.length > MAX_LINE_CHARS ? l.slice(0, MAX_LINE_CHARS) : l)).join("\n") : t;
}
