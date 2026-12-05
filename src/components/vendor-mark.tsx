import { cn } from "@/lib/cn";
import { initials } from "@/lib/format";

/** A vendor's round mark: initials on one quiet surface. Colour is kept for status, so vendors never compete with it. */
export function VendorMark({ name, className }: { name: string; className?: string }) {
  return <span aria-hidden className={cn("grid size-11 shrink-0 place-items-center rounded-full bg-muted font-heading text-sm font-semibold text-foreground", className)}>{initials(name) || "?"}</span>;
}
