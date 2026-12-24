"use client";
import Link from "next/link";
import { useMemo } from "react";
import { ChartCard } from "@/components/charts/kpi-charts";
import { useAppState } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { riseForecasts } from "@/lib/econ/survival";
import { isSimulated } from "@/lib/evidence";
import { fmtDate } from "@/lib/format";
import { vendorHref } from "@/lib/private-ref";

export function RiseForecast() {
  const state = useAppState();
  const rows = useMemo(() => riseForecasts(state.invoices.filter((i) => !isSimulated(i)), state.vendors, today()), [state]);
  return (
    <ChartCard title="When a price rise is likely" subtitle="From how long past prices lasted">
      {!rows.length ? <p className="text-sm text-muted-foreground">Not enough past price rises to say. This needs at least two from one vendor, or three across your vendors.</p> : (
        <ul className="space-y-2 text-sm" data-testid="rise-forecast">{rows.map((r) => (
          <li key={r.vendorId}>
            <Link href={vendorHref(r.vendorId)} className="font-medium hover:underline">{r.vendorName}</Link>: {r.due ? <strong>check your contract now</strong> : <>check on {fmtDate(r.alertOn)}</>}, a rise is likely around {fmtDate(r.expectedOn)}.
            <span className="block text-xs text-muted-foreground">Half of prices lasted {r.months} months or less ({r.events} rises seen from {r.basis}). An estimate, not a notice from the vendor.</span>
          </li>
        ))}</ul>
      )}
    </ChartCard>
  );
}
