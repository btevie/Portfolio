"use client";
import { useMemo, useState } from "react";
import { Field, fieldClass } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { readCash, splitCash, type CashBill } from "@/lib/payments/split-cash";

/** "I cannot pay everything": where the cash goes. Personal bills in euros only; it pays nothing itself. */
export function CashSplit({ bills, today }: { bills: CashBill[]; today: string }) {
  const [cash, setCash] = useState("");
  const value = readCash(cash);
  const key = JSON.stringify(bills); // the list is rebuilt on every render; only a change in it is worth searching again
  const plan = useMemo(() => (value === null ? null : splitCash(JSON.parse(key) as CashBill[], value, today)), [key, value, today]);
  if (!bills.length) return null;
  const m = (v: string) => formatMoney(v, "EUR");
  return (
    <details className="mb-4 rounded-xl bg-card px-4 py-3 ring-1 ring-border" data-testid="cash-split">
      <summary className="cursor-pointer text-sm font-semibold">Not enough to pay everything?</summary>
      <div className="mt-2 space-y-2 text-sm">
        <p className="text-xs text-muted-foreground">For bills overdue or due in the next 30 days, in euros, billed to you as a consumer.</p>
        <div className="w-48"><Field label="Cash you can use now" htmlFor="split-cash"><input id="split-cash" inputMode="decimal" className={fieldClass} value={cash} onChange={(e) => setCash(e.target.value)} placeholder="0.00" /></Field></div>
        {cash.trim() && !plan && <p role="alert" className="text-xs text-warn">Type an amount such as 250 or 1.250,50.</p>}
        {plan && (
          <>
            <p className="num text-xs text-muted-foreground">Splitting {m(value!)}. Held amounts are disputed or still need a check before you pay them.</p>
            <ul className="divide-y">
              {plan.shares.map((s) => (
                <li key={s.id} className="flex flex-wrap justify-between gap-2 py-2"><span className="min-w-0 break-words font-medium">{s.label}</span>
                  <span className="num">pay {m(s.pay)}{Number(s.unpaid) > 0 && <span className="text-warn">, short {m(s.unpaid)}</span>}{Number(s.held) > 0 && <span className="text-muted-foreground">, hold {m(s.held)}</span>}</span></li>
              ))}
            </ul>
            <p className="num">{Number(plan.short) > 0 ? `${m(plan.short)} short. If reminders go unanswered, collection costs could reach ${m(plan.costRisk)}; this split keeps that as low as it can.` : `Everything undisputed is covered, with ${m(plan.left)} left.`}</p>
            <p className="num text-xs text-muted-foreground">Statutory interest on what stays unpaid, held amounts included if they turn out to be owed: about {m(plan.interest30)} per 30 days at {plan.ratePct}% a year{plan.rateStale ? " (an older year’s rate: check the current one)" : ""}.</p>
            <p className="text-xs text-muted-foreground">A company may refuse a part payment, and a contract may set its own late fees. Before holding anything back, tell them in writing what you dispute and why, and ask for a payment arrangement for the rest. This is not legal advice.</p>
          </>
        )}
      </div>
    </details>
  );
}
