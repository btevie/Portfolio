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
  if (!s.disputed.gt(0) && !s.saved.gt(0)) return null; // flagged money is already the big figure on the dashboard, so it is not repeated here
  const tiles = [
    { id: "disputed", label: "In dispute", hint: "not received yet", value: s.disputed, href: "/disputes", tone: "text-primary" },
    { id: "saved", label: "Money back", hint: "recorded as back", value: s.saved, href: "/disputes", tone: "text-ok" },
  ];
  const shown = tiles.filter((t) => t.value.gt(0));
  return (
    <section aria-label="Recoverable and saved" data-testid="money-strip" className={cn("@container min-w-0", className)}>
      <ul className="grid grid-cols-2 gap-3 text-center">
        {shown.map(({ id, label, hint, value, href, tone }) => (
          <li key={id} className="min-w-0">
            <Link href={href} title={hint} data-testid={`money-strip-${id}`} className="block min-h-11 rounded-lg focus-visible:outline-2 focus-visible:outline-ring">
              <span className="block text-sm text-muted-foreground">{label}</span>
              <span className="num mt-1.5 block text-xl font-semibold break-words">{formatMoney(value, s.currency)}</span>
              <span className={cn("mt-1 block text-xs", tone)}>{hint}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
