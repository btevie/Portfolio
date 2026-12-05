"use client";
import { useSyncExternalStore } from "react";
import { formatMoney } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import { auditAll, invoiceExposure, isOpen } from "@/lib/data/selectors";
import { actions, getSnapshotState } from "@/lib/data/store";
import type { AppState, Invoice } from "@/lib/types";
import { Button, Modal } from "@/components/ui";

let pending: string | null = null;
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
const setPending = (id: string | null) => { pending = id; listeners.forEach((l) => l()); };

const exposureOf = (state: AppState, audits: ReturnType<typeof auditAll>, inv: Invoice) => invoiceExposure((audits[inv.id]?.findings ?? []).filter((f) => isOpen(state, f, audits)), inv.total);

/** Every "mark paid" goes through here: a clean bill is recorded at once, one with an unresolved overcharge asks first. */
export function requestPaid(id: string) {
  const state = getSnapshotState();
  const inv = state.invoices.find((i) => i.id === id);
  if (!inv) return;
  if (exposureOf(state, auditAll(state), inv).gt(0)) setPending(id);
  else actions.setInvoicePaymentStatus(id, "paid");
}

export function PayGuard() {
  const id = useSyncExternalStore(subscribe, () => pending, () => null);
  const { state, audits } = useAudited();
  const inv = state.invoices.find((i) => i.id === id);
  return (
    <Modal open={!!inv} onClose={() => setPending(null)} title="This bill has a possible overcharge">
      {inv && <p className="text-sm text-muted-foreground">{inv.vendorName}: {formatMoney(exposureOf(state, audits, inv), inv.currency)} is not resolved yet. This only records the bill as paid; Overbill pays nothing.</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button onClick={() => setPending(null)}>Cancel</Button>
        <Button variant="danger" onClick={() => { if (inv) actions.setInvoicePaymentStatus(inv.id, "paid"); setPending(null); }}>Pay full amount anyway</Button>
      </div>
    </Modal>
  );
}
