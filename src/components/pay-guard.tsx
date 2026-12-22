"use client";
import { IbanHold } from "@/components/ui/domain-icons";
import { useEffect, useSyncExternalStore } from "react";
import { triggerHaptic } from "@/lib/haptics";
import { formatMoney } from "@/lib/audit/money";
import { useAudited, TWO_STAGE_FROM } from "@/lib/data/hooks";
import { auditAll, invoiceExposure, isOpen, peekAudit } from "@/lib/data/selectors";
import { actions, getSnapshotState } from "@/lib/data/store";
import type { AppState, Invoice } from "@/lib/types";
import { isRemittanceHeld, remittanceReview } from "@/lib/ap/remittance-alerts";
import { timingFlag, timingHeld } from "@/lib/ap/pre-payment";
import { Button, Modal } from "@/components/ui";
import { StakeNote } from "@/components/stake-note";
import { payeeStake } from "@/lib/stakes";
import { D } from "@/lib/audit/money";

let pending: string | null = null;
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
const setPending = (id: string | null) => { pending = id; listeners.forEach((l) => l()); };

const exposureOf = (state: AppState, audits: ReturnType<typeof auditAll>, inv: Invoice) => invoiceExposure((audits[inv.id]?.findings ?? []).filter((f) => isOpen(state, f, audits)), inv.total);

/** Changed bank details the person has not yet checked with the vendor, or null. */
const driftOf = (state: AppState, inv: Invoice) => {
  if (inv.isCredit) return null;
  const r = remittanceReview(inv, state.invoices, state.vendors, state.ap);
  return isRemittanceHeld(r) ? { headline: r.headline, diffs: r.drift.diffs, notes: r.alerts.filter((a) => !a.field || !r.drift.diffs.some((d) => d.field === a.field)).map((a) => a.message) } : null;
};

/** Arrived at month end or just before a holiday, and not yet confirmed as expected, or null. */
const timingOf = (state: AppState, inv: Invoice) => { const f = timingFlag(inv, state.ap); return timingHeld(f) ? f : null; };

/** Every "mark paid" goes through here: a clean bill is recorded at once, one with an unresolved overcharge asks first. */
export function requestPaid(id: string) {
  const state = getSnapshotState();
  const inv = state.invoices.find((i) => i.id === id);
  if (!inv) return;
  // On a large book the full audit may still be running: ask in the dialog, which waits for it, instead of freezing this click or trusting the quick subset.
  const audits = state.invoices.length > TWO_STAGE_FROM ? peekAudit(state) : auditAll(state);
  if (!audits || exposureOf(state, audits, inv).gt(0) || driftOf(state, inv) || timingOf(state, inv)) setPending(id);
  else actions.setInvoicePaymentStatus(id, "paid");
}

export function PayGuard() {
  const id = useSyncExternalStore(subscribe, () => pending, () => null);
  const { state, audits, provisional } = useAudited();
  const inv = state.invoices.find((i) => i.id === id);
  const drift = inv ? driftOf(state, inv) : null;
  const timing = inv ? timingOf(state, inv) : null;
  const exposure = inv ? exposureOf(state, audits, inv) : null!;
  const flagged = !!drift || !!timing || (!!exposure && exposure.gt(0));
  useEffect(() => { if (flagged) triggerHaptic("warning"); }, [flagged, id]); // payee/payment details changed, or a possible overcharge: a distinct alert
  return (
    <Modal open={!!inv} onClose={() => setPending(null)} title={drift ? "Payment details changed" : timing ? "Arrived at a busy time" : exposure?.gt(0) ? "This bill has a possible overcharge" : "Record as paid?"}>
      {inv && drift && (
        <div role="alert" className="mb-3 rounded-lg bg-bad-bg px-3 py-2 text-sm text-bad ring-1 ring-bad-line">
          <p className="flex items-center gap-2 font-semibold"><IbanHold className="size-4 shrink-0" aria-hidden />{drift.headline}</p>
          <ul className="mt-1 space-y-1 text-xs">{drift.diffs.map((d) => <li key={d.field + d.actual}>{d.field === "iban" || d.field === "accountSuffix" ? "Account" : d.field === "method" ? "Method" : "Payee"}: expected {d.expected}, bill says {d.actual}. {d.note}</li>)}</ul>
          {drift.notes.length > 0 && <ul className="mt-1 space-y-1 text-xs">{drift.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          <p className="mt-2 text-xs">Call the vendor on a number you already had (not one from this bill) before paying.</p>
        </div>
      )}
      {inv && drift && (() => { const k = payeeStake(D(inv.total).times(100).round().toNumber(), inv.currency, Math.max(1, drift.diffs.length)); return k ? <StakeNote stake={k} className="mb-3" /> : null; })()}
      {inv && timing && <p role="alert" className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn ring-1 ring-warn-line">{timing.headline}</p>}
      {inv && exposure.gt(0) && <p className="text-sm text-muted-foreground">{inv.vendorName}: {formatMoney(exposure, inv.currency)} is not resolved yet. This only records the bill as paid; Overbill pays nothing.</p>}
      {inv && !drift && !timing && exposure.lte(0) && <p className="text-sm text-muted-foreground">You checked the payment details with the vendor. This only records the bill as paid; Overbill pays nothing.</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button onClick={() => setPending(null)}>Cancel</Button>
        {drift && <Button data-haptic="heavy" onClick={() => { if (inv) actions.verifyPayee(inv.id); }}>I checked these details with the vendor</Button>}
        {timing && <Button data-haptic="heavy" onClick={() => { if (inv) actions.confirmTiming(inv.id); }}>Yes, I expected this bill</Button>}
        <Button variant="danger" data-haptic="heavy" disabled={!!drift || !!timing || provisional} onClick={() => { if (inv) actions.setInvoicePaymentStatus(inv.id, "paid"); setPending(null); }}>{provisional ? "Checking this bill…" : drift ? "Hold: details unchecked" : timing ? "Hold: timing unconfirmed" : "Mark paid anyway"}</Button>
      </div>
    </Modal>
  );
}
