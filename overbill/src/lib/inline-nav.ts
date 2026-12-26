/** Index of the next (+1) or previous (-1) editable figure, or -1 at either end so Tab never wraps or traps. */
export function neighbourIndex(at: number, count: number, step: 1 | -1): number {
  if (at < 0) return -1;
  const to = at + step;
  return to >= 0 && to < count ? to : -1;
}
