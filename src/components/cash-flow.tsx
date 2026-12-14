"use client";
import Link from "next/link";
import { useMemo } from "react";
import { HeartPulse } from "lucide-react";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { cashFlow, FLOW_LABEL } from "@/lib/insights";
import { dueOn, ledger } from "@/lib/engine/ledger";
import { cn } from "@/lib/cn";

/** Unpaid bills by when they fall due, each real bill once. Confirmed applied credit is netted off; disputes are not. */
export function CashFlowView() {
  const state = useAppState();
  const flows = useMemo(() => {
    const positions = ledger(state);
    return cashFlow(state.invoices, today(), (i) => dueOn(positions, i));
  }, [state]);
  if (flows.length === 0) return null;
  return (
    <section aria-labelledby="flow-h" className="mt-6" data-testid="cash-flow">
      <h2 id="flow-h" className="mb-1 text-sm font-semibold">What is due, and when</h2>
      <p className="mb-2 text-xs text-muted-foreground">Unpaid bills by due date, less part payments and credit you confirmed as applied. A re-sent copy counts once. Disputes are not subtracted, and currencies are never added together.</p>
      {flows.map((f) => {
        const max = Math.max(...f.buckets.map((b) => Number(b.total)), 1);
        return (
          <div key={f.currency} className="mb-3 rounded-xl bg-card p-4 ring-1 ring-border">
            <p className="mb-2 flex items-baseline justify-between text-sm"><span className="font-medium">{f.currency}</span><span className="num whitespace-nowrap font-semibold tabular-nums">{formatMoney(f.total, f.currency)} unpaid</span></p>
            <ul className="space-y-3">
              {f.buckets.map((b) => (
                <li key={b.bucket}>
                  <Link href={`/invoices?pay=${b.bucket === "overdue" ? "overdue" : "unpaid"}`} className="block rounded-lg py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-3">
                    <span className="flex items-baseline justify-between gap-3 text-sm">
                      <span className={cn("font-medium", b.bucket === "overdue" && "text-bad")}>{FLOW_LABEL[b.bucket]}<span className="ml-2 text-xs font-normal text-muted-foreground">{b.invoices.length} bill{b.invoices.length === 1 ? "" : "s"}</span>{b.medical > 0 && <span className="ml-2 inline-flex items-center gap-1 text-xs font-medium text-foreground"><HeartPulse className="size-3" aria-hidden />{b.medical} medical</span>}</span>
                      <span className="num shrink-0 whitespace-nowrap text-right font-semibold tabular-nums">{formatMoney(b.total, f.currency)}</span>
                    </span>
                    <span aria-hidden className="mt-1.5 block h-2.5 overflow-hidden rounded-full bg-foreground/10"><span className={cn("block h-full rounded-full", b.bucket === "overdue" ? "bg-bad" : "bg-primary")} style={{ width: `${Math.max(4, (Number(b.total) / max) * 100)}%` }} /></span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
