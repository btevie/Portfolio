"use client";
import Link from "next/link";
import { useMemo } from "react";
import { Percent } from "lucide-react";
import { formatMoney } from "@/lib/audit/money";
import { daysLeftText, discountOpportunities, fromMinor, savingsByCurrency, toMinor } from "@/lib/ap/early-discount";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import type { Invoice } from "@/lib/types";

const OPEN_CASE = new Set(["flagged", "disputed", "vendor_responded", "credit_issued"]);

/**
 * Early-payment discounts ("2/10 net 30") that are still open, soonest first, with the exact saving and the last day to pay.
 * Advice only: Overbill pays nothing. A bill with part of it in dispute is quoted on the undisputed rest.
 */
export function DiscountWatch({ invoices, withinDays = 14, limit = 5, className }: { invoices: Invoice[]; withinDays?: number; limit?: number; className?: string }) {
  const state = useAppState();
  const disputedByInvoice = useMemo(() => {
    const m: Record<string, number> = {};
    for (const r of state.recovery) if (r.invoiceId && OPEN_CASE.has(r.status)) m[r.invoiceId] = (m[r.invoiceId] ?? 0) + (toMinor(r.amount) ?? 0);
    return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, fromMinor(v)]));
  }, [state.recovery]);
  const rows = useMemo(() => discountOpportunities(invoices, today(), { withinDays, disputedByInvoice }), [invoices, withinDays, disputedByInvoice]);
  if (!rows.length) return null;
  const totals = Object.entries(savingsByCurrency(rows)).map(([c, v]) => formatMoney(fromMinor(v), c)).join(", ");
  return (
    <section aria-label="Early-payment discounts" data-testid="discount-watch" className={cn("rounded-xl bg-card px-4 py-3 ring-1 ring-line", className)}>
      <h2 className="flex flex-wrap items-center gap-x-2 text-sm font-semibold"><Percent className="size-4 text-ok" aria-hidden />Discounts ending soon<span className="num font-normal text-ok">keep {totals}</span></h2>
      <ul className="mt-2 divide-y divide-line">
        {rows.slice(0, limit).map((r) => (
          <li key={r.invoiceId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-sm">
            <Link href={`/invoices/${r.invoiceId}`} className="min-w-0 font-medium hover:underline">{r.vendorName} <span className="num font-normal text-muted-foreground">{r.number}</span></Link>
            <span className="num text-right">
              <span className="font-semibold text-ok">{formatMoney(fromMinor(r.savingsMinor), r.currency)}</span>
              <span className="block text-xs text-muted-foreground">pay {formatMoney(fromMinor(r.payMinor), r.currency)} by {fmtDate(r.cutoff)} · <span className={cn(r.daysLeft <= 2 && "font-medium text-warn")}>{daysLeftText(r.daysLeft)}</span></span>
            </span>
          </li>
        ))}
      </ul>
      {rows.length > limit && <p className="mt-1 text-xs text-muted-foreground">and {rows.length - limit} more</p>}
    </section>
  );
}
