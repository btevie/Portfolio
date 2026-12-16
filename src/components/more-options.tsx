import type { ReactNode } from "react";

/** Secondary choices tucked beside one primary action, so the common case is a single click. Native <details>: keyboard and screen-reader friendly with no script. */
export function MoreOptions({ label = "Other ways", children }: { label?: string; children: ReactNode }) {
  return (
    <details data-no-print className="group inline-block">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center rounded-full px-3 text-sm font-medium text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">{label}</summary>
      <div className="mt-2 flex flex-wrap gap-2">{children}</div>
    </details>
  );
}
