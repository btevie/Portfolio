"use client";
import { useState } from "react";
import { Landmark } from "lucide-react";
import { debitIncreases, parseBankCsv, type DebitAlert } from "@/lib/direct-debit";
import { formatMoney } from "@/lib/audit/money";
import { creditPosition } from "@/lib/credits";
import { useAppState } from "@/lib/data/store";
import { INCOMING_WORDS, parseStatement } from "@/lib/payments/match";
import { reconcile, type ReconcileIssue } from "@/lib/quant/reconcile";
import { today } from "@/lib/data/selectors";
import { Card, Pill } from "@/components/ui";

const MAX_BYTES = 5 * 1024 * 1024;

/** Reads a bank CSV in the browser, never stores it, and lists direct debits that went up while the 8-week refund window is still open. */
export function DebitWatch() {
  const [alerts, setAlerts] = useState<DebitAlert[] | null>(null);
  const [msg, setMsg] = useState("");
  const [issues, setIssues] = useState<ReconcileIssue[]>([]);
  const state = useAppState();

  async function onFile(f: File | undefined) {
    if (!f) return;
    if (f.size > MAX_BYTES) { setMsg("That file is too large (5 MB max)."); return; }
    const text = await f.text();
    let st = parseStatement(text);
    if (st.ambiguous) {
      st = parseStatement(text, { convention: st.suggested ?? "negative-out" });
      st = { ...st, txs: st.txs.filter((t) => !INCOMING_WORDS.test(t.description)) }; // the sign was a guess: never count a refund as a payment
    }
    const credits = state.invoices.filter((i) => i.isCredit).map((credit) => ({ credit, remaining: creditPosition(state, credit).remaining.toString() }));
    setIssues(reconcile(st.txs, state.invoices, credits));
    const rows = parseBankCsv(text);
    if (!rows.length) { setAlerts(null); setMsg("Couldn't read debits from that file. Use a CSV export from your bank with date, name and amount columns."); return; }
    setMsg(`Read ${rows.length} debits on this device. Nothing was uploaded or saved.`);
    setAlerts(debitIncreases(rows, today()));
  }

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0"><h2 className="flex items-center gap-2 text-sm font-semibold"><Landmark className="size-4" aria-hidden />Direct-debit watch</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Upload a bank CSV to spot automatic debits that went up. You can usually get an authorised SEPA debit refunded for 8 weeks.</p></div>
        <label className="inline-flex min-h-10 cursor-pointer items-center rounded-lg border border-input px-3 text-sm font-medium hover:bg-muted">Choose bank CSV
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} /></label>
      </div>
      {msg && <p role="status" className="mt-2 text-xs text-muted-foreground">{msg}</p>}
      {issues.length > 0 && <ul aria-label="Bank and bill mismatches" className="mt-3 divide-y divide-line">{issues.map((i) => <li key={`${i.kind}${i.line}`} className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-sm"><span className="min-w-0">{i.why}</span><Pill tone="warn">{formatMoney(i.amount, state.invoices.find((x) => x.id === i.invoiceId)?.currency ?? "EUR")}</Pill></li>)}</ul>}
      {alerts && (alerts.length === 0 ? <p className="mt-3 text-sm text-ok">No increased debits inside the refund window.</p> : (
        <ul className="mt-3 divide-y divide-line">
          {alerts.map((a) => (
            <li key={`${a.counterparty}${a.date}`} className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-sm">
              <span className="min-w-0"><span className="font-medium">{a.counterparty}</span> took {formatMoney(a.amount, "EUR")} on {a.date}, up {formatMoney(a.increase, "EUR")} ({a.pct}%) from {formatMoney(a.previous, "EUR")}.
                <span className="mt-0.5 block text-xs text-muted-foreground">Ask your bank for a refund (&ldquo;storneren&rdquo;) in its app by {a.refundBy}. Overbill can’t reverse it for you.</span></span>
              <Pill tone={a.urgent ? "bad" : "warn"}>{a.daysLeft} day{a.daysLeft === 1 ? "" : "s"} left</Pill>
            </li>
          ))}
        </ul>
      ))}
    </Card>
  );
}
