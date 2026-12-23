import Link from "next/link";
import { cn } from "@/lib/cn";

/** Plain statement of how bills are handled. Static on purpose: it only says what the app does, and /privacy lists the exceptions. */
export function LocalBadge({ className }: { className?: string }) {
  return (
    <Link href="/privacy" className={cn("inline-flex min-h-11 w-fit items-center gap-2 text-sm text-muted-foreground hover:text-foreground", className)}>
      Read on this device. Files you add are never uploaded.
    </Link>
  );
}
