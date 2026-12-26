"use client";
import Link from "next/link";
import { formatMoney } from "@/lib/audit/money";
import { useMemo } from "react";
import { History } from "lucide-react";
import { useAudited } from "@/lib/data/hooks";
import { priorDisputes } from "@/lib/dispute-history";
import { voidedRefundsDue } from "@/lib/ledger/voided-refunds";
import { todayISO } from "@/lib/calendar-date";
import type { Invoice } from "@/lib/types";

/** One calm line when this vendor already has an unresolved dispute: shown on the new bill, quiet when there is none. */
export function DisputeHistoryCue({ inv }: { inv: Invoice }) {
  const { state } = useAudited();
  const list = useMemo(() => priorDisputes(state, inv, todayISO()), [state, inv]);
  if (!list.length) return null;
  const top = list[0];
  return (
    <p role="note" className="mb-4 flex items-start gap-2 rounded-lg bg-warn/10 px-3 py-2 text-sm ring-1 ring-warn/30">
      <History className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0">{top.text}{list.length > 1 ? ` ${list.length - 1} more open with this vendor.` : ""} <Link href="/disputes" className="font-semibold underline">See disputes</Link></span>
    </p>
  );
}

/** On a voided bill that was paid: what is still owed back after refunds and credits already recorded. Quiet when nothing is owed. */
export function VoidedRefundCue({ inv }: { inv: Invoice }) {
  const { state } = useAudited();
  const due = useMemo(() => voidedRefundsDue(state).find((x) => x.invoiceId === inv.id), [state, inv.id]);
  if (!inv.voided || !due) return null;
  return (
    <p role="note" className="mb-4 flex items-start gap-2 rounded-lg bg-warn/10 px-3 py-2 text-sm ring-1 ring-warn/30">
      <History className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0">This bill was voided after {formatMoney(due.paid, due.currency)} was paid. {due.back !== "0.00" && `${formatMoney(due.back, due.currency)} has come back. `}<strong>{formatMoney(due.due, due.currency)}</strong> is still owed to you.</span>
    </p>
  );
}
