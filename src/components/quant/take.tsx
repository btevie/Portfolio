import { cn } from "@/lib/cn";

/** The plain-English reading that goes with an exact figure. */
export function Take({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p data-testid="takeaway" className={cn("text-sm text-foreground", className)}><span className="font-semibold">In short: </span>{children}</p>;
}
