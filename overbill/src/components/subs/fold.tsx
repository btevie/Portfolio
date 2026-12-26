import { ChevronDown } from "lucide-react";
import { Card } from "@/components/ui";

/** A card that starts closed: the title and one headline figure stay visible, the detail is a tap away. Keeps long pages short. */
export function Fold({ title, hint, children, defaultOpen = false }: { title: string; hint?: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean }) {
  return (
    <Card className="mb-3">
      <details className="group" open={defaultOpen}>
        <summary data-haptic="medium" className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
          <span className="text-sm font-semibold">{title}</span>
          <span className="flex items-center gap-2 text-sm text-muted-foreground">{hint}<ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden /></span>
        </summary>
        <div className="border-t border-line">{children}</div>
      </details>
    </Card>
  );
}
