"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Clock3, ListChecks, MailPlus, Undo2, X } from "lucide-react";
import { D, formatMoney } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import { actionQueue, today, type QueueItem } from "@/lib/data/selectors";
import { actions, getSnapshotState } from "@/lib/data/store";
import { deltaLabel, triageable } from "@/lib/engagement";
import { setSnoozed, useSnoozed } from "@/lib/prefs";
import { haptic } from "@/lib/celebrate";
import { play } from "@/lib/sound";
import { Button, Modal } from "@/components/ui";
import { cn } from "@/lib/cn";

type Choice = "dispute" | "confirm" | "snooze" | "dismiss";
const LABEL: Record<Choice, string> = { dispute: "Saved under Disputes", confirm: "Marked as wrong", snooze: "Hidden here for 7 days", dismiss: "Marked as fine" };

/** The one "check these" button: opens a card-by-card review of findings with no decision yet. Shows `fallback` when there are none. */
export function TriageButton({ className, fallback = null }: { className?: string; fallback?: React.ReactNode }) {
  const { state, audits } = useAudited();
  const snoozed = useSnoozed();
  const waiting = useMemo(() => actionQueue(state, audits).filter((q) => triageable(state, q.finding, snoozed)), [state, audits, snoozed]);
  const [deck, setDeck] = useState<QueueItem[] | null>(null); // fixed while open, so progress never jumps
  return (
    <>
      {waiting.length > 0 ? <Button variant="primary" className={cn("detent", className)} onClick={() => setDeck(waiting)}><ListChecks className="size-4" aria-hidden />Check {waiting.length} problem{waiting.length === 1 ? "" : "s"}</Button> : fallback}
      <Modal open={deck !== null} onClose={() => setDeck(null)} title="Check problems">
        {deck && <Deck items={deck} onClose={() => setDeck(null)} />}
      </Modal>
    </>
  );
}

function Deck({ items, onClose }: { items: QueueItem[]; onClose: () => void }) {
  const [done, setDone] = useState<{ choice: Choice; changed: boolean }[]>([]);
  const [back, setBack] = useState(false);
  const at = done.length, item = items[at];

  function choose(choice: Choice) {
    if (!item) return;
    const { finding: f, invoice: i } = item;
    const before = getSnapshotState();
    if (choice === "dispute") actions.addRecovery({ vendorId: i.vendorId, vendorName: i.vendorName, invoiceId: i.id, findingId: f.id, title: f.title, amount: f.amountAtRisk, currency: i.currency, notes: "" });
    else if (choice === "snooze") { const d = new Date(`${today()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 7); setSnoozed(f.id, d.toISOString().slice(0, 10)); }
    else actions.setDecision(f.id, choice === "confirm" ? "confirmed" : "dismissed");
    haptic(8); play("tick"); setBack(false);
    setDone([...done, { choice, changed: getSnapshotState() !== before }]);
  }
  function undo() {
    const last = done[done.length - 1];
    if (!last) return;
    if (last.choice === "snooze") setSnoozed(items[done.length - 1].finding.id, null);
    else if (last.changed) actions.undo();
    play("tick"); setBack(true); setDone(done.slice(0, -1));
  }

  return (
    <div>
      <p className="num text-sm text-muted-foreground" aria-live="polite">{at} of {items.length} checked{at > 0 ? ` · ${LABEL[done[at - 1].choice]}` : ""}</p>
      <div role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={at} className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-primary transition-[width] duration-200" style={{ width: `${(at / items.length) * 100}%` }} />
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={item?.finding.id ?? "end"} initial={{ opacity: 0, x: back ? -40 : 40 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: back ? 40 : -40 }} transition={{ duration: 0.16 }} className="mt-3 rounded-xl bg-muted/60 p-4">
          {item ? (
            <>
              <p className="text-sm font-semibold">{item.invoice.vendorName} <span className="font-normal text-muted-foreground">{item.invoice.number}</span></p>
              <p className="num mt-2 font-heading text-2xl font-semibold text-warn">{deltaLabel(item.finding, item.invoice.currency)}</p>
              <p className="mt-1 text-sm font-medium">{item.finding.title}</p>
              <p className="mt-1 text-sm text-muted-foreground">{item.finding.explanation}</p>
              <p className="num mt-2 text-xs text-muted-foreground">Bill total {formatMoney(item.invoice.total, item.invoice.currency)}. Possible, not confirmed.</p>
              <Link href={`/invoices/${item.invoice.id}`} onClick={onClose} className="inline-flex min-h-11 items-center text-sm font-medium text-primary">Open the bill</Link>
            </>
          ) : <p className="py-4 text-center text-sm font-semibold">All {items.length} checked.</p>}
        </motion.div>
      </AnimatePresence>
      {item ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button variant="primary" className="detent" disabled={!D(item.finding.amountAtRisk).gt(0)} onClick={() => choose("dispute")}><MailPlus className="size-4" aria-hidden />Ask for money back</Button>
          <Button className="detent" onClick={() => choose("confirm")}><Check className="size-4" aria-hidden />Yes, this is wrong</Button>
          <Button className="detent" onClick={() => choose("snooze")}><Clock3 className="size-4" aria-hidden />Decide later</Button>
          <Button className="detent" onClick={() => choose("dismiss")}><X className="size-4" aria-hidden />This is fine</Button>
        </div>
      ) : <Button variant="primary" className="detent mt-3 w-full" onClick={onClose}>Done</Button>}
      {item && <p className="mt-2 text-center text-xs text-muted-foreground">Nothing is sent. “Ask for money back” saves a case under Disputes.</p>}
      <Button className="mt-2 w-full" disabled={!at} onClick={undo}><Undo2 className="size-4" aria-hidden />Undo</Button>
    </div>
  );
}
