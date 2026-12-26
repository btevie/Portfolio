import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/cn";
import type { LineDelta } from "@/lib/line-delta";

/** "Expected €114.00 → Billed €124.00", on the line it is about. The words carry the meaning; the colour only repeats it. */
export function DeltaBadge({ d, className }: { d: LineDelta; className?: string }) {
  return (
    <span data-testid="line-delta" className={cn("num flex w-fit max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-lg px-2 py-1 text-xs ring-1", d.severe ? "bg-bad-bg text-bad ring-bad-line" : "bg-warn-bg text-warn ring-warn-line", className)}>
      <span>Expected <strong className="font-semibold">{d.expected}</strong></span>
      <ArrowRight className="size-3 shrink-0" aria-hidden />
      <span>Billed <strong className="font-semibold">{d.billed}</strong></span>
    </span>
  );
}
