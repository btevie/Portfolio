"use client";
import Link from "next/link";
import { useMemo } from "react";
import { Download, ShieldCheck, Trash2 } from "lucide-react";
import { ZeroFeeShield } from "@/components/ui/domain-icons";
import { Button, Card, SectionHeader } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { downloadBlob } from "@/lib/download";
import { sovereigntyLedgers, workspaceFile } from "@/lib/guard/sovereignty";
import { subActions } from "@/lib/subs/store";
import { getMoneyState } from "@/lib/money/store";
import { leverageSnapshot } from "@/lib/leverage-store";
import { markBackedUp } from "@/lib/backup";

/** What you kept against what a negotiation app would have taken, plus the way out: one-click export and a clean reset. */
export function SovereigntyCard({ onErase }: { onErase?: () => void }) {
  const state = useAppState();
  const ledgers = useMemo(() => sovereigntyLedgers(state, today()), [state]);
  const top = ledgers.find((l) => l.currency === state.settings.currency) ?? ledgers[0];
  const fmt = (n: string, c: string) => formatMoney(n, c as never);
  function exportAll() { downloadBlob(workspaceFile(state, subActions.read(), getMoneyState(), leverageSnapshot()), "overbill-workspace.json", "application/json"); markBackedUp(); }
  return (
    <Card className="mb-4" data-testid="sovereignty-card">
      <SectionHeader title="100% yours" action={<ZeroFeeShield className="size-5 text-ok" aria-hidden />} description="Negotiation apps typically keep 35% to 60% of what they save you. Overbill keeps nothing: it runs in this browser and has no share of your savings. The 35% to 60% range is an assumption about those apps, not a measured figure." />
      <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        {top ? (
          <>
            <div>
              <p className="text-xs font-medium text-muted-foreground">You kept (100%)</p>
              <p className="num font-heading text-2xl font-semibold break-words text-primary">{fmt(top.kept, top.currency)}</p>
              <ul className="mt-2 space-y-1 text-sm text-muted-foreground">{top.lines.map((l) => <li key={l.label}>{l.label}: <span className="num font-medium text-foreground">{fmt(l.amount, top.currency)}</span> <span className="text-xs">({l.basis})</span></li>)}</ul>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">A 35% to 60% broker would have taken</p>
              <p className="num font-heading text-2xl font-semibold break-words">{fmt(top.feeLow, top.currency)} to {fmt(top.feeHigh, top.currency)}</p>
              <p className="mt-2 text-sm text-muted-foreground">You would have been left with {fmt(top.leftLow, top.currency)} to {fmt(top.leftHigh, top.currency)}.</p>
            </div>
            {ledgers.length > 1 && <p className="text-xs text-muted-foreground sm:col-span-2">Other currencies are never added together: {ledgers.filter((l) => l !== top).map((l) => `${fmt(l.kept, l.currency)} kept`).join(", ")}.</p>}
          </>
        ) : <p className="text-sm text-muted-foreground sm:col-span-2">Nothing counted yet. Refunds you record on a dispute and promised discounts that show up on a bill are added here, and every cent of them is yours.</p>}
      </div>
      <div className="flex flex-col gap-3 border-t border-line p-4 sm:flex-row sm:items-center sm:p-5">
        <p className="flex flex-1 items-start gap-2 text-sm text-muted-foreground"><ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />Everything lives in this browser. Take it with you in one file, or wipe it.</p>
        <div className="grid gap-2 sm:flex sm:flex-wrap [&_a]:w-full [&_a]:justify-center [&_button]:w-full sm:[&_a]:w-auto sm:[&_button]:w-auto">
          <Button variant="primary" onClick={exportAll}><Download aria-hidden className="size-4" />Export everything</Button>
          {onErase ? <Button variant="danger" onClick={onErase}><Trash2 aria-hidden className="size-4" />Erase local data</Button>
            : <Link href="/settings?tab=privacy" className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-medium hover:bg-muted"><Trash2 aria-hidden className="size-4" />Erase or restore</Link>}
        </div>
      </div>
    </Card>
  );
}
