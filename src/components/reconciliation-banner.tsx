"use client";

import { Scale } from "lucide-react";
import { Button } from "@/components/ui/button";
import { gapText, holdOf, RECONCILIATION_CODE } from "@/lib/audit/reconcile-gate";
import { formatMoney } from "@/lib/audit/money";
import { reviewProposals } from "@/lib/audit/proposals";
import { actions } from "@/lib/data/store";
import type { Invoice } from "@/lib/types";

/**
 * Calm, not an alarm: names each field that is not verified, shows the exact gap when the figures do not meet, and offers the ways
 * to settle it. "Confirm" is only offered when a confirmation can settle something: an unreadable date has to be typed.
 */
export function ReconciliationBanner({ inv, onFix }: { inv: Invoice; onFix: () => void }) {
  const hold = holdOf(inv);
  if (!hold) return null;
  const mismatch = hold.reasons.includes("mismatch"), photo = hold.reasons.includes("low_ocr"), r = hold.residual;
  const money = (v: string) => formatMoney(v, inv.currency);
  const proposals = reviewProposals(inv);
  return (
    <div role="status" data-testid="reconciliation-banner" data-code={mismatch ? RECONCILIATION_CODE : photo ? "LOW_OCR_CONFIDENCE" : "UNVERIFIED_FIELDS"} className="mb-4 flex items-start gap-3 rounded-2xl bg-warn-bg px-4 py-3 text-sm text-warn ring-1 ring-warn-line">
      <Scale className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">
        <p className="font-semibold">Needs quick review{mismatch && r ? <>: off by <span className="tabular-nums">{gapText(r.difference, inv.currency)}</span></> : photo ? ": the photo was hard to read" : ""}</p>
        {mismatch && r && <p className="mt-0.5 tabular-nums">The lines, tax, fees and discounts come to {money(r.expected)}. The bill total reads {money(r.stated)}.</p>}
        <p className="mt-1 font-medium">Not verified yet:</p>
        <ul data-testid="unverified-fields" className="list-disc space-y-0.5 pl-5 tabular-nums">{hold.fields.map((f) => <li key={f.field} data-field={f.field} className="break-words"><span className="font-medium">{f.label}.</span> {f.why}</li>)}</ul>
        {proposals.length > 0 && <ul data-testid="review-proposals" className="mt-1 list-disc space-y-0.5 pl-5 tabular-nums">{proposals.map((p) => <li key={p} className="break-words">{p}</li>)}</ul>}
        <p className="mt-1">No overcharge is claimed until this is settled.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" className="min-h-11" onClick={onFix}>Check the lines</Button>
          {hold.confirmable && <Button size="sm" variant="secondary" className="min-h-11" onClick={() => actions.confirmFigures(inv.id)}>The bill prints these figures</Button>}
        </div>
      </div>
    </div>
  );
}
