"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { D, formatMoney, isValidDecimal } from "@/lib/audit/money";
import { balanceDue } from "@/lib/bill-ops";
import { isSimulated } from "@/lib/evidence";
import { waterfall, type ShieldSettings } from "@/lib/cash-shield";
import { useAudited } from "@/lib/data/hooks";
import { today } from "@/lib/data/selectors";
import { clearedBillIds } from "@/lib/cleared";
import { parseShield, useHygiene, useShieldRaw, setShield } from "@/lib/guard-prefs";
import { amountOrRaw } from "@/lib/parse-guards";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Button, fieldClass } from "@/components/ui";

function useShield() {
  const { state, audits } = useAudited();
  const currency = state.settings.currency;
  const raw = useShieldRaw();
  const settings = useMemo(() => parseShield(raw, currency), [raw, currency]);
  const paused = useHygiene().paused;
  const cleared = useMemo(() => clearedBillIds(state, audits), [state, audits]);
  const result = useMemo(() => (settings ? waterfall(state.invoices, cleared, settings, currency, today(), new Set(Object.keys(paused))) : null), [settings, state.invoices, cleared, currency, paused]);
  // Every unpaid bill counts, held ones too: a part-payment on a held bill still left the account after the balance was typed.
  const unpaid = useMemo(() => state.invoices.filter((i) => i.currency === currency && !i.isCredit && i.paymentStatus !== "paid" && !isSimulated(i)), [state.invoices, currency]);
  const owed = useMemo(() => Object.fromEntries(unpaid.map((i) => [i.id, balanceDue(i)])), [unpaid]);
  const paidAt = useMemo(() => Object.fromEntries(unpaid.map((i) => [i.id, i.paidAmount ?? "0"])), [unpaid]);
  return { currency, settings, result, cleared, owed, paidAt, unpaidIds: unpaid.map((i) => i.id) };
}

/** Home: one line with the figure, or an invitation to set it up. */
export function SafeToSpendCard() {
  const { currency, result } = useShield();
  const short = result && D(result.safeToSpend).lt(0);
  return (
    <Link href="/pay-run#safe-to-spend" data-testid="safe-card" className={cn("flex min-h-14 items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm ring-1", short ? "bg-warn-bg text-warn ring-warn-line" : "bg-card ring-border")}>
      <span className="flex items-center gap-2 font-medium">{short ? <ShieldAlert className="size-4" aria-hidden /> : <ShieldCheck className="size-4 text-primary" aria-hidden />}{!result ? "Set a cash buffer" : short ? "Buffer at risk" : "Safe to spend"}</span>
      {result && <span className="num font-semibold">{formatMoney(result.safeToSpend, currency)}</span>}
    </Link>
  );
}

export function SafeToSpend() {
  const { currency, settings, result, owed, paidAt, unpaidIds } = useShield();
  const [edit, setEdit] = useState(false);
  const money = (x: string) => formatMoney(x, currency);
  const short = result && D(result.safeToSpend).lt(0);
  return (
    <section id="safe-to-spend" aria-labelledby="safe-h" data-testid="safe-to-spend" className="mb-5 rounded-xl bg-card p-4 ring-1 ring-border">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="safe-h" className="text-sm font-semibold">Safe to spend ({currency})</h2>
        {settings && !edit && <Button size="sm" onClick={() => setEdit(true)}>Update balance</Button>}
      </div>
      {(!settings || edit) && <ShieldForm key={currency} initial={settings} onSave={(s) => { setShield(currency, { ...s, pending: unpaidIds, due: owed, paidAt }); setEdit(false); }} />}
      {result && settings && <>
        <p className={cn("num mt-1 text-2xl font-semibold", short ? "text-bad" : "text-ok")}>{money(result.safeToSpend)}</p>
        <p className="text-xs text-muted-foreground">Lowest balance until {fmtDate(result.end)} is {money(result.lowest)}, less your {money(settings.buffer)} buffer. Balance {money(settings.balance)} entered {fmtDate(settings.asOf)}; no income is assumed.</p>
        {settings.asOf < today() && <p role="note" className="mt-1 text-xs text-warn">That balance is not from today. Update it before you rely on this.</p>}
        {result.firstBreach && <p role="alert" className="mt-2 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn ring-1 ring-warn-line">Paying {result.firstBreach.label} on {fmtDate(result.firstBreach.date)} takes you to {money(result.firstBreach.after)}, below your buffer.</p>}
        {result.heldCount > 0 && <p className="mt-2 text-xs text-muted-foreground">Not scheduled: {result.heldCount} bill{result.heldCount === 1 ? "" : "s"} on hold worth {money(result.held)}.</p>}
        {result.lapsed.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Not counted, no recent bill: {result.lapsed.join(", ")}.</p>}
        <details className="mt-2 text-sm"><summary className="min-h-11 cursor-pointer content-center font-medium">Waterfall: {result.events.length} payment{result.events.length === 1 ? "" : "s"}, {money(result.scheduled)}</summary>
          <ol className="divide-y divide-line">{result.events.map((e, n) => (
            <li key={n} className="flex items-start justify-between gap-3 py-2">
              <span className="min-w-0">{e.invoiceId ? <Link href={`/invoices/${e.invoiceId}`} className="font-medium hover:underline">{e.label}</Link> : <span className="font-medium">{e.label}</span>}<span className="block text-xs text-muted-foreground">{e.kind === "renewal" ? "Expected" : "Send"} {fmtDate(e.date)}{e.late ? ", may arrive after the due date" : ""}</span></span>
              <span className="num shrink-0 text-right">−{money(e.amount)}<span className={cn("block text-xs", e.breach ? "font-semibold text-bad" : "text-muted-foreground")}>leaves {money(e.after)}{e.breach ? " (below buffer)" : ""}</span></span>
            </li>
          ))}</ol>
        </details>
      </>}
    </section>
  );
}

function ShieldForm({ initial, onSave }: { initial: ShieldSettings | null; onSave: (s: ShieldSettings) => void }) {
  const [v, setV] = useState({ balance: initial?.balance ?? "", buffer: initial?.buffer ?? "", clearing: String(initial?.clearingDays ?? 1), horizon: String(initial?.horizonDays ?? 30) });
  const balance = amountOrRaw(v.balance), buffer = amountOrRaw(v.buffer || "0");
  const valid = v.balance.trim() !== "" && isValidDecimal(balance) && isValidDecimal(buffer) && !buffer.startsWith("-");
  return (
    <form className="mt-2 grid gap-2 text-sm sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (valid) onSave({ balance, buffer, clearingDays: Number(v.clearing), horizonDays: Number(v.horizon), asOf: today(), pending: [] }); }}>
      <label className="grid gap-1">Bank balance now<input className={fieldClass} inputMode="decimal" value={v.balance} onChange={(e) => setV({ ...v, balance: e.target.value })} /></label>
      <label className="grid gap-1">Buffer to keep<input className={fieldClass} inputMode="decimal" value={v.buffer} onChange={(e) => setV({ ...v, buffer: e.target.value })} /></label>
      <label className="grid gap-1">Working days a transfer needs<select className={fieldClass} value={v.clearing} onChange={(e) => setV({ ...v, clearing: e.target.value })}>{[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
      <label className="grid gap-1">Look ahead<select className={fieldClass} value={v.horizon} onChange={(e) => setV({ ...v, horizon: e.target.value })}>{[14, 30, 60].map((n) => <option key={n} value={n}>{n} days</option>)}</select></label>
      <p className="text-xs text-muted-foreground sm:col-span-2">Saved in this browser only, unencrypted, and not part of backups.</p>
      <div className="sm:col-span-2"><Button type="submit" variant="primary" disabled={!valid}>Save</Button></div>
    </form>
  );
}
