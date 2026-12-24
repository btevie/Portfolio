"use client";
import { useMemo, useState } from "react";
import { D, formatMoney } from "@/lib/audit/money";
import { netOpen } from "@/lib/ledger/net-open";
import { actions, useAppState } from "@/lib/data/store";
import { caseFigures } from "@/lib/recovery";
import { buildShortPay } from "@/lib/short-pay";
import { notify } from "@/lib/toast";
import { todayISO } from "@/lib/calendar-date";
import type { Currency, Invoice } from "@/lib/types";
import { Button, Card, Field, fieldClass } from "@/components/ui";

const AMT = /^\d{1,9}(\.\d{1,6})?$/;

/** Pay this bill short by an overcharge you are still disputing, with the itemised explanation to send the vendor. Plans only: nothing is saved or marked paid. */
export function ShortPayCard({ inv }: { inv: Invoice }) {
  const state = useAppState(), { recovery } = state;
  const open = useMemo(() => recovery.filter((r) => r.source !== "demo" && r.vendorId === inv.vendorId && r.currency === inv.currency && caseFigures(r).outstanding.gt(0)), [recovery, inv.vendorId, inv.currency]);
  const [shown, setShown] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [ref, setRef] = useState(""), [amt, setAmt] = useState("");
  const m = (v: string) => formatMoney(v, inv.currency as Currency);

  const credits = [
    ...open.filter((r) => picked[r.id]).map((r) => ({ ref: r.title.slice(0, 40) || `case ${r.id.slice(0, 6)}`, amount: caseFigures(r).outstanding.toFixed(2), description: r.title })),
    ...(ref.trim() && AMT.test(amt) ? [{ ref: ref.trim(), amount: amt }] : []),
  ];
  // A half-typed or unreadable credit must not be left out silently: the advice would then deduct less than the person meant.
  const manualBad = Boolean(ref.trim() || amt.trim()) && !(ref.trim() && AMT.test(amt));
  const plan = credits.length && !manualBad ? buildShortPay(inv, credits, { paidOn: todayISO() }) : null;
  const after = plan && !("error" in plan) ? netOpen(state, inv, [plan]) : null;
  if (inv.isCredit || inv.paymentStatus === "paid" || D(inv.total).lte(0)) return null;
  if (!shown) return <div className="mb-4"><Button size="sm" variant="secondary" onClick={() => setShown(true)}>Pay short by a disputed overcharge</Button></div>;

  return (
    <Card className="mb-4 space-y-3 p-4" data-testid="short-pay">
      <div><h3 className="font-heading text-base font-semibold">Pay short by a disputed overcharge</h3><p className="text-sm text-muted-foreground">Take an overcharge you are still disputing off this bill, and send the vendor the sum so their accounts team can see why.</p></div>
      {open.length > 0 && <fieldset className="space-y-1"><legend className="text-xs text-muted-foreground">Your open disputes with {inv.vendorName}</legend>
        {open.map((r) => <label key={r.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!picked[r.id]} onChange={(e) => setPicked({ ...picked, [r.id]: e.target.checked })} /><span>{r.title}</span><span className="num ml-auto">{m(caseFigures(r).outstanding.toFixed(2))}</span></label>)}
      </fieldset>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Credit reference" htmlFor="sp-ref" hint="Your dispute or credit note number"><input id="sp-ref" className={fieldClass} value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
        <Field label={`Amount (${inv.currency})`} htmlFor="sp-amt"><input id="sp-amt" inputMode="decimal" className={fieldClass} value={amt} onChange={(e) => setAmt(e.target.value)} /></Field>
      </div>
      {state.ap?.shortPays?.[inv.id] && <p className="text-xs text-muted-foreground" data-testid="short-pay-on-file">On your exception list until the credit note arrives. <button type="button" className="font-medium text-primary hover:underline" onClick={() => actions.clearShortPay(inv.id)}>Credit note received: remove it</button></p>}
      {manualBad && <p role="alert" className="text-sm text-bad">Give both a reference and an amount such as 25.00, or clear both fields.</p>}
      {plan && ("error" in plan ? <p role="alert" className="text-sm text-bad">{plan.error}</p> : (
        <div className="space-y-2">
          <p className="num text-sm font-medium" data-testid="short-pay-equation">{plan.equation}</p>
          {after && <p className="num text-xs text-muted-foreground" data-testid="short-pay-open">Open balance on this bill after the deduction: {m(after.open)}. {after.notes.join(" ")}</p>}
          <pre className="whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">{plan.remittance}</pre>
          <Button size="sm" variant="primary" onClick={() => { actions.recordShortPay(plan); void navigator.clipboard.writeText(plan.remittance).then(() => notify({ message: "Remittance advice copied. The offset is on your exception list until the credit note arrives.", tone: "ok" })); }}>Copy remittance advice</Button>
        </div>
      ))}
    </Card>
  );
}
