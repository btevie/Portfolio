"use client";
import { configFromSettings } from "@/lib/audit/engine";
import { formatMoney } from "@/lib/audit/money";
import { useAppState, actions } from "@/lib/data/store";
import { cascadeFor } from "@/lib/insights/cascade";
import { traceFor } from "@/lib/insights/trace";
import type { AuditFinding, Invoice } from "@/lib/types";
import { Button } from "@/components/ui";

/** Knock-on amounts, the structured audit trace, and a per-vendor mute. */
export function FindingExtras({ f, inv }: { f: AuditFinding; inv: Invoice }) {
  const state = useAppState();
  const c = cascadeFor(inv, f);
  const m = (v: string) => formatMoney(v, inv.currency);
  return (
    <div className="space-y-3">
      {c && <div><h4 className="eyebrow">Direct and knock-on amounts</h4>
        <p className="num mt-1.5">Overcharge {m(c.direct)} + tax on it {m(c.tax)}{c.feeLines.length > 0 && <> + knock-on {c.feeLines.join(", ")} {m(c.fee)} and its tax {m(c.feeTax)}</>} = <strong>{m(c.total)}</strong></p></div>}
      <details><summary className="cursor-pointer font-medium">Rule trace</summary>
        <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-3 text-xs">{JSON.stringify(traceFor(f, configFromSettings(state.settings)), null, 2)}</pre>
        <Button size="sm" className="mt-2" onClick={() => actions.muteRule(inv.vendorId, f.ruleId)}>Mute this check type for {inv.vendorName}</Button>
        <p className="mt-1 text-xs text-muted-foreground">Hides every finding of type “{f.ruleId.replace(/_/g, " ")}” for this vendor. Undo in Settings.</p>
      </details>
    </div>
  );
}
