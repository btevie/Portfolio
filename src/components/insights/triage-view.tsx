"use client";
import { QueueTabs } from "@/components/queue-tabs";
import Link from "next/link";
import { isTypingTarget } from "@/lib/keys";
import { newId } from "@/lib/ids";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Inbox, Plus, Trash2 } from "lucide-react";
import { D, formatMoney, isValidDecimal, str2, sum } from "@/lib/audit/money";
import { DAY, parseISO } from "@/lib/audit/normalize";
import { useAudited } from "@/lib/data/hooks";
import { invoiceExposure, isOpen, today } from "@/lib/data/selectors";
import { actions } from "@/lib/data/store";
import { fmtDate } from "@/lib/format";
import { triageProgress, triageQueue } from "@/lib/insights/triage";
import { flaggedBills } from "@/lib/insights/flagged-bills";
import { useSnoozed } from "@/lib/prefs";
import { play } from "@/lib/sound";
import { SoundToggle } from "@/components/sound-toggle";
import type { Invoice } from "@/lib/types";
import { DisputeKitEditor } from "@/components/dispute-kit";
import { Button, Card, EmptyState, Field, fieldClass, LinkButton, Modal, PageHeader } from "@/components/ui";
import { ContinueFromData } from "@/components/continue-on";

export function TriageView() {
  const { state, audits } = useAudited();
  const snoozed = useSnoozed();
  const flagged = useMemo(() => flaggedBills(state, audits, snoozed), [state, audits, snoozed]);
  const queue = triageQueue(state, today(), flagged);
  const inv = queue[0];
  const { done, total } = triageProgress(state, today(), flagged);
  const findings = inv ? (audits[inv.id]?.findings ?? []).filter((f) => isOpen(state, f, audits)) : [];
  const [modal, setModal] = useState<"dispute" | "edit" | null>(null);
  const [target, setTarget] = useState<Invoice | null>(null);
  const [last, setLast] = useState<{ id: string; text: string } | null>(null);

  const act = useCallback((key: string) => {
    // Undo works with the queue finished too, so it comes before the check for a current bill.
    if (key === "z") { if (last) { actions.setTriage(last.id, null); setLast(null); play("undo"); } return; }
    if (!inv) return;
    if (key === "a" || key === "s") {
      actions.setTriage(inv.id, key === "a" ? { status: "approved" } : { status: "snoozed", until: new Date(parseISO(today())! + 7 * DAY).toISOString().slice(0, 10) });
      play(key === "a" ? "approve" : "snooze");
      setLast({ id: inv.id, text: `${inv.vendorName} ${inv.number} ${key === "a" ? (inv.paymentStatus === "paid" ? "checked" : "approved") : "snoozed for 7 days"}${key === "a" && findings.length && inv.paymentStatus !== "paid" ? ". Its finding is still open, so Pay run keeps it on hold" : ""}` });
    }
    if (key === "d" && findings.length) { setTarget(inv); setModal("dispute"); }
    if (key === "e") { setTarget(inv); setModal("edit"); }
  }, [inv, findings.length, last]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (modal || e.repeat || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(el) || document.querySelector("[role=dialog],[role=alertdialog]")) return;
      const k = e.key.toLowerCase();
      if ("adsez".includes(k) && k.length === 1) { e.preventDefault(); act(k); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [act, modal]);

  return (
    <>
      <PageHeader title="One at a time" />
      <QueueTabs current="/triage" />
      <p role="status" className="mb-3 min-h-11 text-sm">{last && <>{last.text}. <button type="button" className="min-h-11 font-semibold text-primary hover:underline" onClick={() => { actions.setTriage(last.id, null); setLast(null); }}>Undo</button></>}</p>
      {!inv ? <Card><EmptyState icon={Inbox} title={total ? `All ${total} decided or snoozed` : "Nothing to decide"} action={<div className="flex w-full flex-col items-center gap-3"><LinkButton href="/pay-run">Go to Pay run</LinkButton><ContinueFromData ctx={{ skip: ["/triage", "/pay-run"] }} bare /></div>}>Nothing is waiting for a decision.</EmptyState></Card> : (
        <Card className="p-5" data-testid="triage-card">
          <div className="flex items-center justify-between gap-2"><p className="num text-xs text-muted-foreground">{done} of {total} decided · {queue.length} waiting</p><SoundToggle className="-my-2" /></div>
          <div role="progressbar" aria-label="Bills decided" aria-valuenow={done} aria-valuemin={0} aria-valuemax={total} className="mt-1 mb-3 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${(done / total) * 100}%` }} /></div>
          <h2 className="text-xl font-semibold"><Link href={`/invoices/${inv.id}`} className="hover:underline">{inv.vendorName} · {inv.number}</Link></h2>
          <p className="num mt-1 text-sm">{formatMoney(inv.total, inv.currency)} · {inv.paymentStatus === "paid" ? "already paid" : `due ${fmtDate(inv.dueDate)}`}</p>
          {findings.length ? <><p className="num mt-3 text-sm font-semibold text-warn">Possible overcharge: {formatMoney(invoiceExposure(findings, inv.total), inv.currency)}</p><ul className="mt-2 space-y-2 text-sm">{findings.map((f) => (
            <li key={f.id} className="rounded-xl bg-muted/60 p-3">
              <p className="font-medium">{f.title}</p>
              <p className="mt-1 text-muted-foreground">{f.explanation}</p>
              {(state.decisions[f.id] ?? "open") === "open"
                ? <div className="mt-2 flex flex-wrap gap-2"><Button size="sm" onClick={() => actions.decideWithUndo(f.id, "confirmed")}>Yes, this is wrong</Button><Button size="sm" onClick={() => actions.decideWithUndo(f.id, "dismissed")}>This is fine</Button></div>
                : <p className="mt-2 text-xs font-semibold text-muted-foreground">{state.decisions[f.id] === "confirmed" ? "Marked as wrong" : "On hold"}</p>}
            </li>))}</ul></> : <p className="mt-3 text-sm text-muted-foreground">Nothing flagged. That is not a guarantee.</p>}
          <div className="mt-4 flex flex-wrap gap-2"><Button variant={findings.length ? undefined : "primary"} onClick={() => act("a")}>{inv.paymentStatus === "paid" ? "Done (A)" : "Approve (A)"}</Button><Button variant={findings.length ? "primary" : undefined} disabled={!findings.length} onClick={() => act("d")}>Dispute (D)</Button><Button onClick={() => act("s")}>Snooze (S)</Button><Button onClick={() => act("e")}>Edit (E)</Button></div>
        </Card>
      )}
      <Modal open={modal === "dispute" && !!target} onClose={() => setModal(null)} title="Dispute note" wide>
        {target && <DisputeKitEditor key={target.id} inv={target} findings={(audits[target.id]?.findings ?? []).filter((f) => isOpen(state, f, audits))} onDone={() => setModal(null)} />}
      </Modal>
      <Modal open={modal === "edit" && !!target} onClose={() => setModal(null)} title="Correct the figures" wide>
        {target && <EditForm key={target.id} inv={target} onDone={() => setModal(null)} />}
      </Modal>
    </>
  );
}

function EditForm({ inv, onDone }: { inv: Invoice; onDone: () => void }) {
  const [v, setV] = useState({ number: inv.number, date: inv.date, dueDate: inv.dueDate, subtotal: inv.subtotal, taxAmount: inv.taxAmount, total: inv.total, discounts: inv.discounts, fees: inv.fees });
  const [lines, setLines] = useState(inv.lineItems);
  const num = (s: string) => isValidDecimal(s) && !s.trim().startsWith("-");
  const valid = !!v.number.trim() && parseISO(v.date) !== null && parseISO(v.dueDate) !== null && lines.every((l) => l.description.trim()) && [v.subtotal, v.taxAmount, v.total, v.discounts, v.fees, ...lines.flatMap((l) => [l.quantity, l.unitPrice, l.total])].every(num);
  // From the lines: subtotal and fees are their sums, and the total follows. A bill whose total already holds the tax stays that way.
  function recalculate() {
    const of = (kind: "item" | "fee") => sum(lines.filter((l) => l.kind === kind && num(l.total)).map((l) => D(l.total.trim())));
    const taxInside = num(inv.taxAmount) && D(inv.taxAmount).gt(0) && D(inv.subtotal).minus(D(inv.discounts)).plus(D(inv.fees)).eq(D(inv.total));
    const before = of("item").minus(num(v.discounts) ? D(v.discounts.trim()) : D(0)).plus(of("fee"));
    setV({ ...v, subtotal: str2(of("item")), fees: str2(of("fee")), total: str2(taxInside || !num(v.taxAmount) ? before : before.plus(D(v.taxAmount.trim()))) });
  }
  const LABEL = { number: "Invoice number", date: "Invoice date", dueDate: "Due date", subtotal: "Subtotal", discounts: "Discounts", fees: "Fees", taxAmount: "Tax", total: "Total" } as const;
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!valid) return; actions.updateInvoice(inv.id, { ...v, lineItems: lines }); onDone(); }} className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{(Object.keys(LABEL) as (keyof typeof LABEL)[]).map((k) => <Field key={k} label={LABEL[k]} htmlFor={`ed-${k}`}><input id={`ed-${k}`} type={k === "date" || k === "dueDate" ? "date" : "text"} maxLength={100} className={fieldClass} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></Field>)}</div>
      {lines.map((l, i) => {
        const name = l.description.trim() || `Line ${i + 1}`;
        const set = (patch: Partial<typeof l>) => setLines(lines.map((x, n) => (n === i ? { ...x, ...patch } : x)));
        return (
          <fieldset key={l.id} className="space-y-2"><legend className="sr-only">{name}</legend>
            <div className="flex items-center gap-2">
              <input aria-label={`${name} description`} placeholder="Description" maxLength={300} className={fieldClass} value={l.description} onChange={(e) => set({ description: e.target.value })} />
              <select aria-label={`${name} type`} className={`${fieldClass} w-auto!`} value={l.kind} onChange={(e) => set({ kind: e.target.value as typeof l.kind })}><option value="item">Item</option><option value="fee">Fee</option></select>
              <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${name}`} onClick={() => setLines(lines.filter((x) => x.id !== l.id))}><Trash2 className="size-4" aria-hidden /></Button>
            </div>
            <div className="grid grid-cols-3 gap-2">{(["quantity", "unitPrice", "total"] as const).map((k) => <input key={k} aria-label={`${name} ${k}`} placeholder={{ quantity: "Quantity", unitPrice: "Unit price", total: "Total" }[k]} inputMode="decimal" className={fieldClass} value={l[k]} onChange={(e) => set({ [k]: e.target.value })} />)}</div>
          </fieldset>
        );
      })}
      <Button type="button" size="sm" onClick={() => setLines([...lines, { id: newId(), description: "", quantity: "1", unitPrice: "", total: "", kind: "item" }])}><Plus className="size-4" aria-hidden />Add line</Button>
      <Button type="button" size="sm" className="ml-2" onClick={recalculate}>Recalculate totals</Button>
      <p className="num text-xs text-muted-foreground">Item lines add up to {str2(sum(lines.filter((l) => l.kind === "item" && num(l.total)).map((l) => D(l.total))))}, fee lines to {str2(sum(lines.filter((l) => l.kind === "fee" && num(l.total)).map((l) => D(l.total))))}.</p>
      <div className="flex justify-end gap-2"><Button type="button" onClick={onDone}>Cancel</Button><Button type="submit" variant="primary" disabled={!valid}>Save and re-check</Button></div>
    </form>
  );
}
