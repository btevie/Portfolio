/** Goal-gradient helpers. Progress only counts actions that really happened, so a started flow never reads 0% and a finished one never lies. */

export interface StepProgressInfo { done: number; total: number; pct: number }

/** Whole-step progress: `done` of `total` steps are really finished. Clamped, integer percent. */
export function stepProgress(done: number, total: number): StepProgressInfo {
  const t = Math.max(1, Math.floor(total));
  const d = Math.min(t, Math.max(0, Math.floor(done)));
  return { done: d, total: t, pct: Math.round((d / t) * 100) };
}

/**
 * Percent when `done` whole steps are finished and the next one is `fraction` (0..1) through.
 * Used where an initial action (a file received) already counts as step 1 and the rest of the pipeline reports its own fraction.
 */
export function blendedPct(done: number, total: number, fraction: number): number {
  const t = Math.max(1, total);
  const d = Math.min(t, Math.max(0, done));
  const f = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  return Math.min(100, Math.max(0, Math.round(((d + (d >= t ? 0 : f)) / t) * 100)));
}

export type OwlTone = "idle" | "scan" | "win";

/** A short, honest cheer for where someone is. Never claims more than has happened. */
export function encouragement(done: number, total: number): { text: string; mood: OwlTone } {
  const { done: d, total: t } = stepProgress(done, total);
  if (d >= t) return { text: "All done. Hoo-ray!", mood: "win" };
  if (d === 0) return { text: "Ready when you are.", mood: "idle" };
  const left = t - d;
  if (left === 1) return { text: "One step to go. Nearly there!", mood: "scan" };
  if (d * 2 >= t) return { text: `Over halfway. ${left} to go.`, mood: "scan" };
  return { text: `Nice start. ${left} to go.`, mood: "idle" };
}
