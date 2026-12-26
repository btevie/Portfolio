"use client";
import { useState } from "react";
import { D, formatMoney, isValidDecimal } from "@/lib/audit/money";
import { balanceDue } from "@/lib/bill-ops";
import { useAppState } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { schedulePayments } from "@/lib/econ/schedule";
import { fmtDate } from "@/lib/format";
import { amountOrRaw } from "@/lib/parse-guards";
import { cn } from "@/lib/cn";
import type { Invoice } from "@/lib/types";
import { fieldClass } from "@/components/ui";

/** Payday-aware order for the euro bills cleared to pay. Nothing is saved or paid. */
export function PaydayScheduler({ invoices }: { invoices: Invoice[] }) {
  const cash = useAppState().ap?.cash;
  const [balance, setBalance] = useState<string | null>(null), [day, setDay] = useState("25"), [income, setIncome] = useState("");
  const bills = invoices.filter((i) => i.currency === "EUR" && /^\d{4}-\d{2}-\d{2}$/.test(i.dueDate) && D(balanceDue(i)).gt(0))
    .map((i) => ({ id: i.id, label: `${i.vendorName} ${i.number}`, amount: D(balanceDue(i)).toFixed(2), dueDate: i.dueDate }));
  if (!bills.length) return null;
  const b = amountOrRaw(balance ?? (cash?.currency === "EUR" ? cash.available : "")), inc = amountOrRaw(income), d = Number(day);
  const ok = isValidDecimal(b) && isValidDecimal(inc) && Number.isInteger(d) && d >= 1 && d <= 31;
  const plan = ok ? schedulePayments(bills, { today: today(), balance: b, income: inc, payday: d }) : null;
  const m = (v: string) => formatMoney(v, "EUR");
  const field = (label: string, value: string, set: (v: string) => void) => <label className="flex flex-col text-xs">{label}<input inputMode="decimal" className={cn(fieldClass, "mt-1 w-32")} value={value} onChange={(e) => set(e.target.value)} /></label>;
  return (
    <section aria-label="Payday plan" className="mb-4 text-sm" data-testid="payday-scheduler">
      <h3 className="font-semibold">Payday plan</h3>
      <div className="mt-2 flex flex-wrap gap-2">{field("Balance now (€)", balance ?? (cash?.currency === "EUR" ? cash.available : ""), setBalance)}{field("Payday (day of month)", day, setDay)}{field("Pay per month (€)", income, setIncome)}</div>
      {!plan ? <p className="mt-2 text-xs text-muted-foreground">Fill in all three to see which day to pay each bill.</p> : <>
        <p className={cn("mt-2 text-xs", plan.shortfall && "text-bad")}>{plan.shortfall ? `Cash does not cover every due date. Worst-case collection costs: ${m(plan.lateCost)}. Ask those vendors for more time before the due date.` : plan.rows.some((r) => r.late) ? "Some bills are already overdue: pay them today. The rest are covered on time." : `Every bill can be paid on its due date. Lowest balance: ${m(plan.lowest)}.`}</p>
        <ul className="mt-2 space-y-1">{plan.rows.map((r) => <li key={r.id}><span className="num font-medium">{r.payOn ? fmtDate(r.payOn) : "Not covered"}</span>: {r.label} {m(r.amount)}{r.late && <span className="text-bad"> (due {fmtDate(r.dueDate)})</span>}</li>)}</ul>
        <p className="mt-2 text-xs text-muted-foreground">Uses only what you enter here; other spending is not counted. Costs are the Dutch statutory maximum, which for consumers applies after a 14-day notice.</p></>}
    </section>
  );
}
