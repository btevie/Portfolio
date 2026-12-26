"use client";
import { useMemo } from "react";
import { Card, SectionHeader } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { sovereigntyLedgers } from "@/lib/guard/sovereignty";

/** Money that has actually come back, and what it is made of. Nothing to show until there is some. */
export function SovereigntyCard() {
  const state = useAppState();
  const ledgers = useMemo(() => sovereigntyLedgers(state, today()), [state]);
  const top = ledgers.find((l) => l.currency === state.settings.currency) ?? ledgers[0];
  const fmt = (n: string, c: string) => formatMoney(n, c as never);
  if (!top) return null;
  return (
    <Card className="mb-4" data-testid="sovereignty-card">
      <SectionHeader title="Money you kept" description="Refunds you marked as received and promised discounts that showed up on a bill." />
      <div className="p-4 sm:p-5">
        <p className="num font-heading text-2xl font-semibold break-words text-primary">{fmt(top.kept, top.currency)}</p>
        <ul className="mt-2 space-y-1 text-sm text-muted-foreground">{top.lines.map((l) => <li key={l.label}>{l.label}: <span className="num font-medium text-foreground">{fmt(l.amount, top.currency)}</span> <span className="text-xs">({l.basis})</span></li>)}</ul>
        {ledgers.length > 1 && <p className="mt-2 text-xs text-muted-foreground">Other currencies are never added together: {ledgers.filter((l) => l !== top).map((l) => `${fmt(l.kept, l.currency)} kept`).join(", ")}.</p>}
      </div>
    </Card>
  );
}
