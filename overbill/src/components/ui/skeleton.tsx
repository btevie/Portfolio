import { cn } from "@/lib/utils";

/** Placeholder block with an organic shimmer: two light bands cross at different speeds, and each block starts at its own point so a list never pulses in lockstep. Still when motion is reduced. */
function Skeleton({ className, style, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="skeleton" className={cn("skeleton rounded-md bg-muted", className)} style={style} {...props} />;
}

export { Skeleton };
