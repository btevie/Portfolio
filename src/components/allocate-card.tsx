"use client";
import { useMemo, useState } from "react";
import { Button, Card, Field, fieldClass, SectionHeader } from "@/components/ui";
import { actions, useAppState } from "@/lib/data/store";
import { allocationTargets, proposeAllocation, type AllocationMode } from "@/lib/allocate";
import type { CreditPosition } from "@/lib/credits";
import { D, formatMoney, isValidDecimal, sum } from "@/lib/audit/money";
import { localISODate } from "@/lib/parse-guards";

/** Splits what is left of a credit across several open bills or disputes. The form only exists once asked for, so it never competes with the one above. */
export function AllocateCard({ pos }: { pos: CreditPosition }) {
  const state = useAppState();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<AllocationMode>("applied");
  const targets = useMemo(() => allocationTargets(state, pos.credit.id, mode), [state, pos.credit.id, mode]);
  const proposal = useMemo(() => proposeAllocation(targets, pos.remaining.toString()), [targets, pos.remaining]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [date, setDate] = useState(localISODate());
  const [reference, setReference] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const amounts = Object.fromEntries(proposal.lines.map((l) => [l.key, Object.prototype.hasOwnProperty.call(typed, l.key) ? typed[l.key] : l.amount]));
  const total = sum(Object.values(amounts).map((v) => (isValidDecimal(v) ? D(v) : D(0))));
  const left = pos.remaining.minus(total);
  const m = (v: string) => formatMoney(v, pos.credit.currency);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = actions.allocateCredit(pos.credit.id, { mode, amounts, date, reference, confirmed });
    setMsg(r.ok ? { ok: true, text: "Allocation recorded." } : { ok: false, text: r.error });
    if (r.ok) { setTyped({}); setReference(""); setConfirmed(false); }
  }

  return (
    <Card>
      <SectionHeader title="Split across several items" description="Share a credit or partial refund between open bills or disputes, to the cent." />
      {!open ? <div className="px-5 pb-5"><Button type="button" onClick={() => setOpen(true)}>Split this credit</Button></div> : (
        <form onSubmit={submit} className="space-y-3 px-5 pb-5 text-sm">
          <Field label="What happened" htmlFor="alloc-mode"><select id="alloc-mode" className={fieldClass} value={mode} onChange={(e) => { setMode(e.target.value as AllocationMode); setTyped({}); setMsg(null); }}><option value="applied">Applied to open bills</option><option value="refunded">Money back, against disputes</option></select></Field>
          {proposal.lines.length === 0 ? <p className="text-muted-foreground">No open {mode === "applied" ? "bills" : "disputes"} from this vendor in {pos.credit.currency}.</p> : <>
            {proposal.lines.map((l) => <Field key={l.key} label={l.label} htmlFor={`alloc-${l.key}`} hint={`${m(l.capacity)} open`}><input id={`alloc-${l.key}`} inputMode="decimal" className={fieldClass} value={amounts[l.key]} onChange={(e) => setTyped((v) => ({ ...v, [l.key]: e.target.value }))} /></Field>)}
            <p className={left.lt(0) ? "text-bad" : "text-muted-foreground"}>{left.lt(0) ? `${m(left.abs().toFixed(2))} more than is left on this credit.` : `${m(left.toFixed(2))} will stay unallocated.`}</p>
            <Field label="Date it happened" htmlFor="alloc-date" hint="YYYY-MM-DD"><input id="alloc-date" className={fieldClass} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="Evidence reference" htmlFor="alloc-ref"><input id="alloc-ref" className={fieldClass} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
            <label className="flex min-h-11 cursor-pointer items-start gap-3"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" /><span>I checked my statement, bank or the vendor’s account and this really happened.</span></label>
            <div className="flex justify-end"><Button type="submit" variant="primary" disabled={!confirmed || left.lt(0)}>Record allocation</Button></div>
          </>}
          {msg && <p role="status" className={msg.ok ? "text-ok" : "text-bad"}>{msg.text}</p>}
        </form>
      )}
    </Card>
  );
}
