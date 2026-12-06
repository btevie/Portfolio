"use client";
import { useMemo, useState } from "react";
import { D, formatMoney, isValidDecimal } from "@/lib/audit/money";
import { planAll, totalsByCurrency, type TimingAction } from "@/lib/ap/discount-timing";
import { amountOrRaw } from "@/lib/parse-guards";
import { useAppState, actions } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import type { Invoice } from "@/lib/types";
import { Button, Pill, fieldClass } from "@/components/ui";

const TONE: Record<TimingAction, "ok" | "neutral" | "warn"> = { "Capture discount": "ok", "Pay on due date": "neutral", "Hold disputed amount": "warn" };
const OPEN_CASE = new Set(["flagged", "disputed", "vendor_responded", "credit_issued"]);

/** When to pay each bill: keep an early-payment discount, wait for the due date, or hold what is in dispute. Advice only: Overbill pays nothing. */
export function TimingOptimizer({ invoices }: { invoices: Invoice[] }) {
  const state = useAppState();
  const cash = state.ap?.cash;
  const [avail, setAvail] = useState<string | null>(null), [buffer, setBuffer] = useState<string | null>(null), [err, setErr] = useState("");
  const disputedByInvoice = useMemo(() => {
    const m: Record<string, string> = {};
    for (const r of state.recovery) if (r.invoiceId && OPEN_CASE.has(r.status)) m[r.invoiceId] = D(m[r.invoiceId]).plus(D(r.amount)).toFixed(2);
    return m;
  }, [state.recovery]);
  const rows = useMemo(() => planAll(invoices, today(), { cash: cash ? { available: cash.available, buffer: cash.buffer } : undefined, disputedByInvoice }), [invoices, cash, disputedByInvoice]);
  const notable = rows.filter((r) => r.plan.action !== "Pay on due date" || D(r.plan.savings).gt(0) || D(r.plan.penaltyNow).gt(0) || D(r.plan.penaltyIfLate).gt(0) || r.plan.terms.discount);
  const save = totalsByCurrency(rows.filter((r) => r.plan.action === "Capture discount"), "savings");
  const pen = totalsByCurrency(rows, "penaltyNow");
  if (!notable.length) return null;

  function saveCash(e: React.FormEvent) {
    e.preventDefault();
    const a = amountOrRaw(avail ?? cash?.available ?? ""), b = amountOrRaw(buffer ?? cash?.buffer ?? "0");
    if (!a && !b) { actions.setCash(null); setErr(""); return; }
    if (!isValidDecimal(a) || !isValidDecimal(b || "0") || D(a).lt(0) || D(b || "0").lt(0)) { setErr("Enter cash on hand and a buffer as plain amounts, e.g. 12000.00"); return; }
    actions.setCash({ available: D(a).toFixed(2), buffer: D(b || "0").toFixed(2), currency: cash?.currency ?? state.settings.currency }); setErr("");
  }
  const fmt = (o: Record<string, string>) => Object.entries(o).map(([c, v]) => formatMoney(v, c)).join(", ");

  return (
    <details className="mb-4 rounded-xl bg-card px-4 py-3 ring-1 ring-border" data-testid="timing-optimizer" open={Object.keys(save).length > 0 || Object.keys(pen).length > 0}>
      <summary className="cursor-pointer text-sm font-semibold">
        Payment timing{Object.keys(save).length > 0 && <span className="ml-2 font-normal text-ok">keep {fmt(save)} in discounts</span>}{Object.keys(pen).length > 0 && <span className="ml-2 font-normal text-bad">{fmt(pen)} in late charges due</span>}
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">Read from the terms printed on each bill; nothing is assumed. A discount is taken on the amount left to pay. Overbill pays nothing: this tells you when.</p>
      <form onSubmit={saveCash} className="mt-3 flex flex-wrap items-end gap-2" aria-label="Cash on hand">
        <label className="text-xs">Cash on hand<input inputMode="decimal" className={cn(fieldClass, "mt-1 w-36")} value={avail ?? cash?.available ?? ""} onChange={(e) => setAvail(e.target.value)} placeholder="optional" /></label>
        <label className="text-xs">Keep at least<input inputMode="decimal" className={cn(fieldClass, "mt-1 w-36")} value={buffer ?? cash?.buffer ?? ""} onChange={(e) => setBuffer(e.target.value)} placeholder="0.00" /></label>
        <Button type="submit" size="sm">Save</Button>
        {err && <p role="alert" className="basis-full text-xs text-bad">{err}</p>}
      </form>
      <ul className="mt-3 space-y-2">
        {notable.map(({ plan, invoice: i }) => (
          <li key={i.id} className="rounded-lg bg-muted/60 px-3 py-2.5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{i.vendorName} <span className="num font-normal text-muted-foreground">{i.number}</span></span>
              <Pill tone={TONE[plan.action]}>{plan.action}</Pill>
            </div>
            <p className="num mt-1 text-xs text-muted-foreground">
              {plan.payOn ? `Pay ${formatMoney(plan.payAmount, i.currency)} on ${fmtDate(plan.payOn)}` : "Nothing to pay yet"}
              {D(plan.savings).gt(0) && <> · {plan.action === "Capture discount" ? "saves" : "discount on the undisputed part"} {formatMoney(plan.savings, i.currency)}</>}
              {plan.impliedApr && <> · {plan.impliedApr}% a year</>}
              {D(plan.penaltyNow).gt(0) && <span className="text-bad"> · late charge due {formatMoney(plan.penaltyNow, i.currency)}</span>}
              {D(plan.penaltyNow).lte(0) && D(plan.penaltyIfLate).gt(0) && <> · 30 days late costs {formatMoney(plan.penaltyIfLate, i.currency)}</>}
            </p>
            <ul className="mt-1 list-disc pl-4 text-xs text-muted-foreground">{plan.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          </li>
        ))}
      </ul>
    </details>
  );
}
