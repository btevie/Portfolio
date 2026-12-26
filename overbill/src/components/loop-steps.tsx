import { cn } from "@/lib/cn";
import { LOOP_STAGES } from "@/lib/loop";
import { stepProgress } from "@/lib/progress";

/** Three bars toward closing the loop. Spans only, so it is valid inside a button; read out as one sentence. */
export function LoopSteps({ stage, className, showCount = false }: { stage: 0 | 1 | 2 | null; className?: string; showCount?: boolean }) {
  if (stage === null) return null;
  const p = stepProgress(stage + 1, LOOP_STAGES.length); // being flagged is already step 1
  return (
    <span role="img" aria-label={`Progress: step ${stage + 1} of 3, ${LOOP_STAGES[stage]}, ${p.pct}%`} data-testid="loop-steps" data-stage={stage} className={cn("grid max-w-xs grid-cols-3 gap-1", className)}>
      {LOOP_STAGES.map((label, i) => (
        <span key={label} aria-hidden className="min-w-0">
          <span className={cn("block h-1 rounded-full transition-colors duration-500", i <= stage ? "bg-primary" : "bg-foreground/10")} />
          <span className={cn("mt-1 block truncate text-[0.6875rem] leading-tight", i === stage ? "font-semibold text-foreground" : "text-muted-foreground")}>{label}</span>
        </span>
      ))}
      {showCount && <span aria-hidden className="num col-span-3 text-[0.6875rem] text-muted-foreground">Step {p.done} of {p.total} · {p.pct}%{stage === 2 ? " · Hoo-ray!" : ""}</span>}
    </span>
  );
}
