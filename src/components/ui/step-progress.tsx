"use client";
import { Owl } from "@/components/ui/owl";
import { cn } from "@/lib/cn";
import { encouragement, stepProgress } from "@/lib/progress";

/**
 * Step tracker with a head start: finished steps are filled, the count and percent use tabular numbers,
 * and the owl cheers a little as milestones land. `pct` overrides the whole-step percent when a step reports its own fraction.
 */
export function StepProgress({ done, total, pct, label, noun = "Step", owl = true, className }: {
  done: number; total: number; pct?: number; label: string; noun?: string; owl?: boolean; className?: string;
}) {
  const p = stepProgress(done, total);
  const value = pct ?? p.pct;
  const cheer = encouragement(p.done, p.total);
  const current = Math.min(p.total, p.done + 1);
  return (
    <div className={cn("space-y-1.5", className)} data-testid="step-progress" data-done={p.done} data-total={p.total}>
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="num font-medium text-foreground">{p.done >= p.total ? `All ${p.total} steps done` : `${noun} ${current} of ${p.total}`}</span>
        <span className="num text-muted-foreground">{value}%</span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${p.done} of ${p.total} steps done, ${value}%`} className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${value}%` }} />
      </div>
      {owl && <p className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status"><Owl size={20} mood={cheer.mood} />{cheer.text}</p>}
    </div>
  );
}
