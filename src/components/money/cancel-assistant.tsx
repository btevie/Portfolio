"use client";
import { useState } from "react";
import { AlertTriangle, Check, Copy, ExternalLink, Ghost } from "lucide-react";
import { Button, Pill } from "@/components/ui";
import { D, formatMoney } from "@/lib/audit/money";
import { copySensitive } from "@/lib/clipboard";
import { cancelPlan, makeCancellation, zombieRefundMessage, type ZombieCharge } from "@/lib/money/cancel";
import { moneyActions, useMoneyStore } from "@/lib/money/store";
import { subActions } from "@/lib/subs/store";
import type { Sub } from "@/lib/subs/engine";
import { notify } from "@/lib/toast";
import type { Currency } from "@/lib/types";
import { today } from "@/lib/data/selectors";
import { useMoney } from "./use-money";

const effective = (from: string, days: number) => new Date(Date.parse(from) + days * 86_400_000).toISOString().slice(0, 10);
const m = (v: string | number, c: string) => formatMoney(String(v), c as Currency);

/** Zombie charges for one cancelled plan, with a ready refund request. */
export function ZombieAlert({ z, sender }: { z: ZombieCharge[]; sender: string }) {
  const store = useMoneyStore();
  const c = store.cancellations.find((x) => x.id === z[0]?.cancellationId);
  if (!c || !z.length) return null;
  const total = z.reduce((s, x) => s.plus(D(x.amount)), D(0)).toFixed(2);
  return (
    <div role="alert" className="rounded-xl bg-bad-bg p-3 text-sm ring-1 ring-bad-line">
      <p className="flex items-center gap-2 font-semibold text-bad"><Ghost className="size-4" aria-hidden />{c.name} charged you after you cancelled</p>
      <ul className="num mt-1 text-xs">{z.map((x) => <li key={x.chargeId} className="flex flex-wrap items-center justify-between gap-2"><span>{x.date} · {m(x.amount, x.currency)} · {x.daysAfter} day{x.daysAfter === 1 ? "" : "s"} after it took effect</span>
        <button type="button" className="min-h-9 cursor-pointer text-xs font-medium underline" onClick={() => moneyActions.dismissCharge(x.chargeId)}>That one is fine</button></li>)}</ul>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button type="button" onClick={() => void copySensitive(zombieRefundMessage(z, c, sender)).then(() => notify({ message: `Refund request for ${m(total, c.currency)} copied` }))}><Copy className="size-4" aria-hidden />Copy refund request</Button>
      </div>
    </div>
  );
}

/** One tap: marks the plan cancelled, starts watching for charges after the effective date, and copies the cancellation message. */
export function CancelAssistant({ sub, sender }: { sub: Sub; sender: string }) {
  const { zombies } = useMoney();
  const store = useMoneyStore();
  const [days, setDays] = useState<number | null>(null);
  const plan = cancelPlan(sub, today(), { sender, ...(days !== null ? { noticeDays: days } : {}) });
  const rec = store.cancellations.find((c) => c.subKey === sub.key);
  const mine = zombies.filter((z) => z.cancellationId === rec?.id);
  function go() {
    const c = makeCancellation(sub, today(), plan.noticeDays, moneyActions.newId());
    subActions.mark(sub.key, "cancelled");
    moneyActions.addCancellation(c);
    void copySensitive(plan.message).catch(() => undefined);
    if (sub.cancelUrl) window.open(sub.cancelUrl, "_blank", "noopener,noreferrer");
    notify({ message: `${sub.name} marked cancelled. Message copied. Watching for charges after ${plan.effectiveOn}.` });
  }
  if (rec || sub.mark === "cancelled") {
    return (
      <div className="space-y-2">
        <p className="flex items-center gap-2 text-sm"><Check className="size-4 text-ok" aria-hidden />Cancelled{rec ? ` on ${rec.cancelledOn}` : ""}. {rec ? <>Watching for any charge after <strong>{effective(rec.cancelledOn, rec.noticeDays)}</strong>.</> : "Not watched for later charges: it was marked cancelled without the assistant."}</p>
        {mine.length > 0 && <ZombieAlert z={mine} sender={sender} />}
        {!rec && <Button type="button" onClick={go}>Start watching for charges</Button>}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {plan.warning && <p role="status" className="flex gap-2 rounded-xl bg-warn-bg p-3 text-sm ring-1 ring-warn-line"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />{plan.warning}</p>}
      <label className="flex items-center gap-2 text-sm">Notice period (days)
        <input type="number" min={0} max={120} inputMode="numeric" className="h-9 w-20 rounded-lg border border-input bg-card px-2 text-sm" value={days ?? plan.noticeDays} onChange={(e) => setDays(Math.max(0, Math.min(120, Math.floor(Number(e.target.value) || 0))))} />
        {sub.noticeAssumed && days === null && <Pill title="Assumed from the kind of bill. Check your contract.">Estimate</Pill>}</label>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">{plan.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
      <details className="rounded-xl bg-muted/60 p-4 text-sm"><summary className="cursor-pointer font-medium">Cancellation message</summary><pre className="mt-2 whitespace-pre-wrap font-sans text-sm">{plan.message}</pre></details>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="primary" onClick={go}>Cancel {sub.name}{sub.cancelUrl ? <ExternalLink className="size-4" aria-hidden /> : null}</Button>
        <span className="text-xs text-muted-foreground">Marks it cancelled, copies the message{sub.cancelUrl ? ", opens your saved link" : ""} and watches for {m(sub.amount, sub.currency)} charges after {plan.effectiveOn}. Nothing is sent for you.</span>
      </div>
    </div>
  );
}
