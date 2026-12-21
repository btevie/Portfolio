"use client";
import Link from "next/link";
import { useState } from "react";
import { Check, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/audit/money";
import { actions } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { LIFECYCLE, lifecycleSteps } from "@/lib/lifecycle";
import { caseFigures } from "@/lib/recovery";
import { Button } from "@/components/ui";
import type { AuditFinding, FindingDecision, Invoice, RecoveryRecord } from "@/lib/types";

/**
 * Flagged → Disputed → Credited / Saved. The next pill is the button. Marking as disputed is one tap;
 * recording money back asks how it came back first, with the exact amount on the button, because that changes the totals.
 */
export function LifecyclePills({ f, inv, record, decision, className }: { f: AuditFinding; inv: Invoice; record: RecoveryRecord | undefined; decision: FindingDecision; className?: string }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const steps = lifecycleSteps(record, decision);
  if (!steps) return null;

  const dispute = () => {
    const rec = record ?? actions.addRecovery({ vendorId: inv.vendorId, vendorName: inv.vendorName, invoiceId: inv.id, findingId: f.id, title: f.title, amount: f.amountAtRisk, currency: inv.currency, notes: "" });
    setError(actions.recordRecoveryEvent(rec.id, { kind: "contacted", date: today(), text: "Marked as disputed" }) ?? "");
  };
  const owed = record ? caseFigures(record).outstanding : null;
  const settle = (kind: "applied" | "received") => {
    if (!record || !owed) return;
    const problem = actions.recordRecoveryEvent(record.id, { kind, date: today(), amount: owed.toFixed(2) });
    setError(problem ?? ""); if (!problem) setAsking(false);
  };
  const press = [undefined, dispute, () => { setError(""); setAsking((v) => !v); }];

  return (
    <div className={className} data-testid="lifecycle">
      <ol aria-label="Dispute progress" className="flex flex-wrap items-center gap-1">
        {LIFECYCLE.map((label, i) => {
          const s = steps[i];
          const look = cn("inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-xs font-medium ring-1 transition-colors motion-reduce:transition-none",
            s === "done" && "bg-muted text-foreground ring-border",
            s === "current" && (i === 2 ? "bg-ok-bg font-semibold text-ok ring-ok-line" : i === 0 ? "bg-warn-bg font-semibold text-warn ring-warn-line" : "bg-accent font-semibold text-accent-foreground ring-border"),
            s === "next" && "cursor-pointer bg-card text-primary ring-primary/50 hover:bg-muted active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-ring",
            s === "later" && "text-muted-foreground ring-border");
          return (
            <li key={label} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
              {s === "next"
                ? <button type="button" onClick={press[i]} aria-expanded={i === 2 ? asking : undefined} aria-label={i === 1 ? "Mark as disputed" : "Record credit or refund"} className={look}>{label}</button>
                : <span aria-current={s === "current" ? "step" : undefined} className={look}>{(s === "done" || (s === "current" && i === 2)) && <Check className="size-3.5" aria-hidden />}{label}</span>}
            </li>
          );
        })}
      </ol>
      {asking && record && owed && steps[2] === "next" && (
        <div role="group" aria-label="How did the money come back?" className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-muted/60 p-2.5 text-xs">
          {owed.gt(0) ? <>
            <span className="num w-full font-medium">How did {formatMoney(owed, inv.currency)} come back?</span>
            <Button size="sm" className="min-h-11" onClick={() => settle("applied")}>Credited on a bill</Button>
            <Button size="sm" className="min-h-11" onClick={() => settle("received")}>Refunded to me</Button>
            <Link href={`/disputes?case=${encodeURIComponent(record.id)}`} className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">A different amount</Link>
          </> : <Link href={`/disputes?case=${encodeURIComponent(record.id)}`} className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">Open the case to finish it</Link>}
          <Button size="sm" variant="secondary" className="min-h-11" onClick={() => setAsking(false)}>Cancel</Button>
        </div>
      )}
      {error && <p role="alert" className="mt-1.5 text-xs text-bad">{error}</p>}
    </div>
  );
}
