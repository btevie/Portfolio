"use client";
import { useMemo } from "react";
import { Button, Card, SectionHeader } from "@/components/ui";
import { actions, useAppState } from "@/lib/data/store";
import { baselineKey, detectBaselineShifts } from "@/lib/baseline";
import { formatMoney } from "@/lib/audit/money";
import { fmtDate } from "@/lib/format";

/** Offers to restart a vendor's price baseline after repeated "that was expected", and shows restarts already made. */
export function BaselineCard({ vendorId }: { vendorId: string }) {
  const state = useAppState();
  const shifts = useMemo(() => detectBaselineShifts(state).filter((s) => s.vendorId === vendorId), [state, vendorId]);
  const done = Object.entries(state.recalibrations ?? {}).filter(([k]) => k.startsWith(`${vendorId}|`));
  if (!shifts.length && !done.length) return null;
  return (
    <Card>
      <SectionHeader title="Price baseline" />
      <div className="space-y-3 px-5 py-4 text-sm">
        {shifts.map((s) => (
          <div key={baselineKey(s.vendorId, s.currency)} className="space-y-2">
            <p>You marked {s.invoiceIds.length} price changes in a row as expected. The new level is about <strong className="num">{formatMoney(s.level, s.currency)}</strong>{s.previous && <> (before: <span className="num">{formatMoney(s.previous, s.currency)}</span>)</>}.</p>
            <Button variant="primary" size="sm" onClick={() => actions.recalibrateBaseline(s.vendorId, s.currency, s.from)}>Use the new price as the baseline</Button>
          </div>
        ))}
        {done.map(([k, v]) => { const currency = k.split("|")[1]; return (
          <div key={k} className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground">{currency} price history starts at {fmtDate(v.from)}.</p>
            <Button size="sm" onClick={() => actions.clearBaseline(k)}>Use full history</Button>
          </div>); })}
      </div>
    </Card>
  );
}
