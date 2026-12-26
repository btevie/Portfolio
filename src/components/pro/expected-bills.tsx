"use client";
import { fmtDate } from "@/lib/format";
import { useMemo } from "react";
import Link from "next/link";
import { formatMoney } from "@/lib/audit/money";
import { useAppState } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { expectedBills } from "@/lib/pro/cadence";
import { Card, Pill, SectionHeader, fieldClass } from "@/components/ui";
import { vendorHref } from "@/lib/private-ref";

/** Bills that usually arrive and have not, as of today or before a month is closed. */
export function ExpectedBillsPanel({ period, onPeriod }: { period: string; onPeriod?: (p: string) => void }) {
  const state = useAppState();
  const valid = /^\d{4}-(0[1-9]|1[0-2])$/.test(period);
  const rows = useMemo(() => expectedBills(state.invoices, state.vendors, today(), valid ? { period } : {}), [state.invoices, state.vendors, period, valid]);
  return (
    <Card data-testid="expected-bills">
      <SectionHeader title="Bills that have not arrived" description="Worked out from each vendor's own billing rhythm. Before you close a month, this lists the bills that should be in." />
      <div className="space-y-3 px-4 pb-4 sm:px-6">
        {onPeriod && <label className="block text-xs">Closing month<input aria-label="Closing month (YYYY-MM)" className={`${fieldClass} mt-1 h-10 w-32`} value={period} maxLength={7} inputMode="numeric" onChange={(e) => onPeriod(e.target.value)} /></label>}
        {rows.length === 0 ? <p role="status" className="text-sm text-muted-foreground">Nothing is missing. Only vendors with at least three bills in a regular rhythm are checked.</p> : (
          <ul className="divide-y divide-border/60">
            {rows.map((r) => (
              <li key={`${r.vendorId}|${r.currency}`} className="flex flex-wrap items-start justify-between gap-2 py-2 text-sm">
                <div className="min-w-0"><Link href={vendorHref(r.vendorId)} className="font-medium text-primary hover:underline">{r.vendorName}</Link><p className="text-xs text-muted-foreground">{r.basis}</p></div>
                <div className="num text-right"><p>{r.daysLate > 0 ? `${r.daysLate} day${r.daysLate === 1 ? "" : "s"} late` : `due ${fmtDate(r.expectedOn)}`}</p><p className="text-xs text-muted-foreground">usually {formatMoney(r.typicalAmount, r.currency)}</p>{r.confidence === "medium" && <Pill>fewer bills to go on</Pill>}</div>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">A missing bill can mean it was cancelled, went to another address, or is not recorded here. The usual amount is the middle of the last three bills, for accruing.</p>
      </div>
    </Card>
  );
}
