"use client";

import { ContractWindow } from "@/components/ui/domain-icons";
import Link from "next/link";
import { useMemo } from "react";
import { contractCountdowns } from "@/lib/contract-end";
import { renewalAlerts } from "@/lib/renewal-alerts";
import { useAppState } from "@/lib/data/store";
import { cn } from "@/lib/cn";
import { vendorHref } from "@/lib/private-ref";

/** Quiet countdown for contracts that end soon, so a one-month notice window is not missed. Hidden when nothing is near. */
export function ContractCountdown() {
  const state = useAppState();
  const items = useMemo(() => contractCountdowns(state.vendors, undefined, undefined, state.invoices), [state.vendors, state.invoices]);
  const alerts = useMemo(() => new Map(renewalAlerts(state.vendors, state.invoices).map((a) => [a.vendorId, a])), [state.vendors, state.invoices]);
  if (!items.length) return null;
  return (
    <section aria-label="Contracts ending soon" className="bg-card px-4 py-3 text-sm" data-testid="contract-countdown">
      <h2 className="flex items-center gap-2 text-xs font-semibold text-muted-foreground"><ContractWindow className="size-4" aria-hidden />Contracts ending soon</h2>
      <ul className="mt-1">
        {items.slice(0, 4).map((c) => (
          <li key={c.vendorId} className={cn(c.urgent && "font-medium")}>
            <Link href={vendorHref(c.vendorId)} className="inline-flex min-h-11 items-center hover:underline">{c.message}</Link>
            <span className="block pb-1 text-xs font-normal text-muted-foreground">
              {c.phase === "passed" ? "Notice date passed" : c.phase === "closing" ? `Cancel window closes in ${c.cancelInDays} day${c.cancelInDays === 1 ? "" : "s"}` : `Cancel window open for ${c.cancelInDays} more days`}
              {" · "}{c.noticeEntered ? `${c.noticeDays}-day notice (yours)` : "one month's notice assumed, add yours on the vendor page"}
              {c.lastBill ? ` · last bill ${c.lastBill.label}` : ""}
              {alerts.get(c.vendorId)?.kind === "rate_lock" ? " · rate lock ends here" : ""}
              {alerts.get(c.vendorId)?.worstCaseMinor !== alerts.get(c.vendorId)?.lastBillMinor ? ` · up to ${alerts.get(c.vendorId)?.currency} ${alerts.get(c.vendorId)?.worstCase} at your price cap` : ""}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
