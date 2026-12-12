"use client";
import Link from "next/link";
import { useMemo } from "react";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/audit/money";
import { moneyStrip } from "@/lib/money-strip";
import type { Audits } from "@/lib/data/selectors";
import type { AppState } from "@/lib/types";

/** Recoverable & saved, in one glance: what is flagged, what is being disputed, what came back. Each figure opens the list behind it. */
export function MoneyStripBar({ state, audits, className }: { state: AppState; audits: Audits; className?: string }) {
  const s = useMemo(() => moneyStrip(state, audits), [state, audits]);
  if (!s.flagged.gt(0) && !s.disputed.gt(0) && !s.saved.gt(0)) return null;
  const tiles = [
    { id: "flagged", label: "Flagged", short: "Flagged", hint: "not disputed yet", value: s.flagged, href: "/invoices?status=attention", tone: "text-warn" },
    { id: "disputed", label: "In dispute", short: "Disputed", hint: "not received yet", value: s.disputed, href: "/disputes", tone: "text-primary" },
    { id: "saved", label: "Credited / saved", short: "Saved", hint: "recorded as back", value: s.saved, href: "/disputes", tone: "text-ok" },
  ];
  const shown = tiles.filter((t) => t.value.gt(0));
  return (
    <section aria-label="Recoverable and saved" data-testid="money-strip" className={cn("@container min-w-0", className)}>
      <ul className="flex flex-nowrap items-center justify-between gap-x-3 overflow-x-auto px-1 text-xs @md:justify-start @md:gap-x-6 @md:text-sm">
        {shown.map(({ id, label, short, hint, value, href, tone }) => (
          <li key={id} className="min-w-0 shrink-0">
            <Link href={href} title={hint} data-testid={`money-strip-${id}`} className="flex min-h-11 items-baseline gap-2 rounded-lg underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
              <span className="text-muted-foreground"><span className="@md:hidden">{short}</span><span className="hidden @md:inline">{label}</span></span>
              <span className={cn("num font-semibold", tone)}>{formatMoney(value, s.currency)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
