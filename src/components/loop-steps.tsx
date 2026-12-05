import { cn } from "@/lib/cn";
import { LOOP_STAGES } from "@/lib/loop";

/** Three bars toward closing the loop. Spans only, so it is valid inside a button; read out as one sentence. */
export function LoopSteps({ stage, className }: { stage: 0 | 1 | 2 | null; className?: string }) {
  if (stage === null) return null;
  return (
    <span role="img" aria-label={`Progress: step ${stage + 1} of 3, ${LOOP_STAGES[stage]}`} data-testid="loop-steps" data-stage={stage} className={cn("grid max-w-xs grid-cols-3 gap-1", className)}>
      {LOOP_STAGES.map((label, i) => (
        <span key={label} aria-hidden className="min-w-0">
          <span className={cn("block h-1 rounded-full transition-colors duration-500", i <= stage ? "bg-primary" : "bg-foreground/10")} />
          <span className={cn("mt-1 block truncate text-[0.6875rem] leading-tight", i === stage ? "font-semibold text-foreground" : "text-muted-foreground")}>{label}</span>
        </span>
      ))}
    </span>
  );
}
