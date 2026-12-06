"use client";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { useVendorStats } from "@/lib/data/hooks";
import { continuationSteps, type ContinuationContext, type Step } from "@/lib/continuation";
import { Owl } from "@/components/ui/owl";
import { Rise } from "@/components/ui/rise";

const ROW = "group flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left outline-none transition-colors active:bg-muted focus-visible:ring-2 focus-visible:ring-ring sm:hover:bg-muted/60";

function Body({ s }: { s: Step }) {
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{s.label}</span>
        {s.hint && <span className="block text-xs text-muted-foreground">{s.hint}</span>}
      </span>
      {s.count !== undefined && <span className="num shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums">{s.count}</span>}
      <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
    </>
  );
}

/**
 * The bottom of a screen that has run out of things to do. A small owl and up to three quiet next moves, each one tap.
 * No timers, no streaks and no pressure: every step is something the person could already do from the menu.
 */
export function ContinueOn({ steps, title = "Where to next", className, bare }: { steps: Step[]; title?: string; className?: string; /** Drop the owl and card, for tight places such as the notification panel. */ bare?: boolean }) {
  if (!steps.length) return null;
  const list = (
    <ul className="space-y-0.5">
      {steps.map((s, i) => (
        <li key={s.id}>
          <Rise i={i}>
            {s.href
              ? <Link href={s.href} data-detent className={ROW}><Body s={s} /></Link>
              : <button type="button" data-detent onClick={s.onClick} className={cn(ROW, "cursor-pointer")}><Body s={s} /></button>}
          </Rise>
        </li>
      ))}
    </ul>
  );
  if (bare) return <nav aria-label={title} data-testid="continue-on" className={cn("w-full text-left", className)}>{list}</nav>;
  return (
    <nav aria-label={title} data-testid="continue-on" className={cn("mx-auto w-full max-w-md rounded-2xl bg-card p-3 ring-1 ring-border", className)}>
      <div className="mb-1 flex items-center gap-2 px-3 pt-1"><Owl size={28} mood="idle" /><h2 className="eyebrow">{title}</h2></div>
      {list}
    </nav>
  );
}

/** Next moves worked out from the person's own bills, cases and subscriptions. */
export function ContinueFromData({ ctx, ...rest }: { ctx?: ContinuationContext } & Omit<React.ComponentProps<typeof ContinueOn>, "steps">) {
  const { state, audits } = useVendorStats();
  return <ContinueOn steps={continuationSteps(state, audits, ctx)} {...rest} />;
}
