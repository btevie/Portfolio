"use client";
import Link from "next/link";
import { useMemo } from "react";
import { Disclosure } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import { actions } from "@/lib/data/store";
import { liveFindings, longitudinalSignals } from "@/lib/longitudinal";
import { outlierRows } from "@/lib/outliers";
import { localISODate } from "@/lib/parse-guards";

/** Contract, promo, creep, overlap and repeat checks for one vendor. Hidden when there is nothing to say. */
export function OverTime({ vendorId }: { vendorId: string }) {
  const { state, audits } = useAudited();
  const signals = useMemo(() => longitudinalSignals(state, localISODate(), liveFindings(state, audits)).filter((s) => s.vendorId === vendorId || s.invoiceIds.some((id) => state.invoices.find((i) => i.id === id)?.vendorId === vendorId)), [state, audits, vendorId]);
  if (!signals.length) return null;
  return (
    <Disclosure className="mb-4" title="Over time" subtitle={`${signals.length} thing${signals.length === 1 ? "" : "s"} seen across several bills`}>
      <ul className="space-y-4 text-sm">{signals.map((s) => (
        <li key={s.id}>
          <p className="font-medium">{s.headline}{s.extra !== "0.00" && <span className="num ml-2 text-warn">{formatMoney(s.extra, s.currency)}</span>}</p>
          <p className="text-muted-foreground">{s.detail}</p>
          <p className="flex flex-wrap gap-x-3">{s.invoiceIds.slice(-4).map((id) => { const i = state.invoices.find((x) => x.id === id); return i ? <Link key={id} href={`/invoices/${id}`} className="inline-flex min-h-9 items-center font-medium text-primary hover:underline">{i.number || i.date}</Link> : null; })}</p>
        </li>
      ))}</ul>
      <p className="mt-3 text-xs text-muted-foreground">These totals can overlap with findings on single bills. Do not add them together.</p>
    </Disclosure>
  );
}

/** Which bills set the "usual" price, with a switch to leave a one-off or a bad read out. */
export function PriceHistoryBills({ vendorId }: { vendorId: string }) {
  const { state } = useAudited();
  const rows = useMemo(() => {
    const currencies = [...new Set(state.invoices.filter((i) => i.vendorId === vendorId).map((i) => i.currency))];
    return currencies.flatMap((c) => outlierRows(state.invoices, vendorId, c)).sort((a, b) => b.invoice.date.localeCompare(a.invoice.date) || b.invoice.createdAt - a.invoice.createdAt); // newest first across currencies
  }, [state.invoices, vendorId]);
  if (rows.length < 3) return null;
  const odd = rows.filter((r) => r.reason && !r.excluded).length, out = rows.filter((r) => r.excluded).length;
  return (
    <Disclosure className="mb-4" title="Bills used for the usual price" subtitle={`${out} left out${odd ? `, ${odd} look unusual` : ""}`}>
      <ul className="divide-y divide-line text-sm">{rows.filter((r, n) => n < 12 || r.reason || r.excluded).map(({ invoice: i, reason, excluded }) => (
        <li key={i.id}>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
            <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" checked={excluded} onChange={(e) => actions.setExcludedFromHistory(i.id, e.target.checked)} />
            <span className="min-w-0"><span className="block">Leave out {i.number || "bill"} · {i.date} · <span className="num">{formatMoney(i.total, i.currency)}</span></span>{reason && <span className="block text-warn">{reason}</span>}</span>
          </label>
        </li>
      ))}</ul>
      <p className="mt-3 text-xs text-muted-foreground">A bill you leave out is still checked and still counts for duplicates, but price, fee, tax and date checks stop comparing other bills with it. The latest 12 are listed, plus any unusual or left-out ones.</p>
    </Disclosure>
  );
}
