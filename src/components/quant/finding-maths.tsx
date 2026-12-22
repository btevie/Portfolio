"use client";
import { todayISO } from "@/lib/calendar-date";
import { useMemo } from "react";
import { configFromSettings } from "@/lib/audit/engine";
import { describeEvidence } from "@/lib/quant/evidence";
import { Pill } from "@/components/ui";
import type { AppState, AuditFinding, Invoice } from "@/lib/types";

const TONE = { proven: "ok", supported: "ok", weak: "warn", insufficient_data: "warn", hint: "info" } as const;
const LABEL = { proven: "Checked fact", supported: "Statistical signal, supported", weak: "Statistical signal, could be ordinary wobble", insufficient_data: "Not enough history", hint: "Pattern hint" } as const;

/**
 * Says what kind of finding this is (a fact checked against the bill, or a statistical signal against the vendor's own history), how far to
 * trust it, and shows the working. It only describes the finding: it never changes it, hides it or moves an amount.
 */
export function FindingMaths({ f, inv, all, state }: { f: AuditFinding; inv: Invoice; all: AuditFinding[]; state: AppState }) {
  const e = useMemo(() => {
    const ctx = { today: todayISO(), invoices: state.invoices.filter((i) => !i.isCredit && !i.voided), baseline: undefined, contractRates: state.contractRates, vendor: state.vendors.find((v) => v.id === inv.vendorId), config: configFromSettings(state.settings) };
    return describeEvidence(inv, ctx as never, all).get(f.id);
  }, [f.id, inv, all, state.invoices, state.contractRates, state.vendors, state.settings]);
  if (!e) return null;
  return (
    <div className="rounded-lg border border-border/50 bg-card/70 p-3 text-sm" data-testid="finding-maths">
      <div className="flex flex-wrap items-center gap-2"><Pill tone={TONE[e.verdict]}>{LABEL[e.verdict]}</Pill>{e.q !== undefined && <span className="num text-xs text-muted-foreground" title="False-discovery rate: how likely this signal is to be chance, allowing for the other checks run on this bill">q = {e.q < 0.001 ? "<0.001" : e.q.toFixed(3)}</span>}</div>
      <p className="mt-1.5">{e.summary}</p>
      {e.maths.length > 0 && (
        <details className="mt-2"><summary className="min-h-10 cursor-pointer font-medium">Show the maths</summary>
          <ol className="num mt-1 list-decimal space-y-1 pl-5 text-xs text-muted-foreground">{e.maths.map((m, i) => <li key={i}>{m}</li>)}</ol>
        </details>
      )}
    </div>
  );
}
