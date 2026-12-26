"use client";
import { fmtDate } from "@/lib/format";
import { IbanHold } from "@/components/ui/domain-icons";
import { useState } from "react";
import { debitIncreases, parseBankCsv, type DebitAlert } from "@/lib/direct-debit";
import { formatMoney } from "@/lib/audit/money";
import { creditPosition } from "@/lib/credits";
import { useAppState } from "@/lib/data/store";
import { CONVENTION_LABEL, parseStatement, type SignConvention } from "@/lib/payments/match";
import { rememberConvention, rememberedConvention } from "@/lib/payments/presets";
import { reconcile, type ReconcileIssue } from "@/lib/quant/reconcile";
import { today } from "@/lib/data/selectors";
import { Button, Card, Pill } from "@/components/ui";

const MAX_BYTES = 5 * 1024 * 1024;

/** Reads a bank CSV in the browser, never stores it, and lists direct debits that went up while the 8-week refund window is still open. */
export function DebitWatch({ bare = false }: { /** Inside a dropdown, which already provides the panel and the title. */ bare?: boolean }) {
  const [alerts, setAlerts] = useState<DebitAlert[] | null>(null);
  const [msg, setMsg] = useState("");
  const [issues, setIssues] = useState<ReconcileIssue[]>([]);
  const state = useAppState();
  const [asking, setAsking] = useState<string | null>(null); // a statement waiting for the person to say which sign means "paid out"

  const [signed, setSigned] = useState<{ text: string; as: SignConvention } | null>(null);

  async function onFile(f: File | undefined) {
    if (!f) return;
    if (f.size > MAX_BYTES) { setMsg("That file is too large (5 MB max)."); return; }
    read(await f.text());
  }

  function read(text: string, convention = rememberedConvention(text)) {
    const st = parseStatement(text, { convention });
    if (st.ambiguous) { setSigned(null); setAsking(text); setAlerts(null); setIssues([]); setMsg(""); return; } // never guess which sign means money out
    setAsking(null);
    setSigned(st.convention && st.convention !== "split-columns" ? { text, as: st.convention } : null);
    const credits = state.invoices.filter((i) => i.isCredit).map((credit) => ({ credit, remaining: creditPosition(state, credit).remaining.toString() }));
    setIssues(reconcile(st.txs, state.invoices, credits));
    const rows = parseBankCsv(text, convention);
    if (!rows.length) { setAlerts(null); setMsg("Couldn't read debits from that file. Use a CSV export from your bank with date, name and amount columns."); return; }
    setMsg(`Read ${rows.length} debits on this device. Nothing was uploaded or saved.`);
    setAlerts(debitIncreases(rows, today()));
  }

  return (
    <Card className={bare ? "rounded-none bg-transparent p-0 shadow-none ring-0 border-0" : "p-4"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">{!bare && <h2 className="flex items-center gap-2 text-sm font-semibold"><IbanHold className="size-4" aria-hidden />Direct-debit watch</h2>}
          <p className="mt-0.5 text-xs text-muted-foreground">Upload a bank CSV to spot automatic debits that went up. You can usually get an authorised SEPA debit refunded for 8 weeks.</p></div>
        <label className="inline-flex min-h-10 cursor-pointer items-center rounded-lg border border-input px-3 text-sm font-medium hover:bg-muted">Choose bank CSV
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} /></label>
      </div>
      {msg && <p role="status" className="mt-2 text-xs text-muted-foreground">{msg}</p>}
      {asking !== null && <div role="group" aria-label="Choose how amounts are signed" className="mt-3 grid gap-2 text-sm"><p>Which amounts in this file are payments you made?</p>{(["negative-out", "positive-out"] as const).map((c) => <Button key={c} className="h-auto min-h-11 whitespace-normal py-2 text-left" onClick={() => { rememberConvention(asking, c); read(asking, c); }}>{CONVENTION_LABEL[c]}</Button>)}</div>}
      {signed && <p className="mt-1 text-xs">Reading amounts as: {CONVENTION_LABEL[signed.as]}. <button type="button" className="min-h-11 cursor-pointer font-semibold text-primary underline" onClick={() => { const next = signed.as === "negative-out" ? "positive-out" : "negative-out"; rememberConvention(signed.text, next); read(signed.text, next); }}>That’s wrong, switch</button></p>}
      {issues.length > 0 && <ul aria-label="Bank and bill mismatches" className="mt-3 divide-y divide-line">{issues.map((i) => <li key={`${i.kind}${i.line}`} className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-sm"><span className="min-w-0">{i.why}</span><Pill tone="warn">{formatMoney(i.amount, state.invoices.find((x) => x.id === i.invoiceId)?.currency ?? "EUR")}</Pill></li>)}</ul>}
      {alerts && (alerts.length === 0 ? <p className="mt-3 text-sm text-ok">No increased debits inside the refund window.</p> : (
        <ul className="mt-3 divide-y divide-line">
          {alerts.map((a) => (
            <li key={`${a.counterparty}${a.date}`} className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-sm">
              <span className="min-w-0"><span className="font-medium">{a.counterparty}</span> took {formatMoney(a.amount, "EUR")} on {fmtDate(a.date)}, up {formatMoney(a.increase, "EUR")} ({a.pct}%) from {formatMoney(a.previous, "EUR")}.
                <span className="mt-0.5 block text-xs text-muted-foreground">{a.confirmed ? "" : "Your file does not say how this was paid. If it was a direct debit: "}{a.confirmed ? "Ask" : "ask"} your bank for a refund (&ldquo;storneren&rdquo;) in its app by {a.refundBy}. Overbill can’t reverse it for you.</span></span>
              <Pill tone={a.urgent ? "bad" : "warn"}>{a.daysLeft} day{a.daysLeft === 1 ? "" : "s"} left</Pill>
            </li>
          ))}
        </ul>
      ))}
    </Card>
  );
}
