"use client";
import Link from "next/link";
import { useMemo } from "react";
import { MissingBillNote } from "@/components/smart-hints";
import { creditBalanceByCurrency, creditsToResolve, formatBalances } from "@/lib/credits";
import { useAppState } from "@/lib/data/store";
import { cn } from "@/lib/cn";

/** Late bills and unapplied credit notes. Shown on To do, so Home stays short. */
export function HomeReminders({ className }: { className?: string }) {
  const state = useAppState();
  const credits = useMemo(() => creditsToResolve(state), [state]);
  return (
    <section aria-label="Reminders" className={cn("space-y-3 text-sm empty:hidden", className)}>
      {credits.length > 0 && (
        <div aria-label="Credit notes to resolve" className="board-card">
          <p><strong>{credits.length} credit note{credits.length === 1 ? "" : "s"} to resolve.</strong> <span className="text-muted-foreground">{formatBalances(creditBalanceByCurrency(credits))} not yet confirmed applied or refunded. Not counted in spending.</span></p>
          <Link href="/invoices?status=credits" className="inline-flex min-h-11 items-center font-medium text-primary">Review credit notes</Link>
        </div>
      )}
      <MissingBillNote />
    </section>
  );
}
