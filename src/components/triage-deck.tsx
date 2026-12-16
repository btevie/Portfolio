"use client";
import Link from "next/link";
import { isTypingTarget } from "@/lib/keys";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, CheckCircle2, Clock3, ListChecks, MailPlus, Undo2, X } from "lucide-react";
import { D, formatMoney } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import { actionQueue, today, type QueueItem } from "@/lib/data/selectors";
import { actions, getSnapshotState } from "@/lib/data/store";
import { deltaLabel, triageable } from "@/lib/engagement";
import { setSnoozed, useSnoozed } from "@/lib/prefs";
import { celebrate, haptic } from "@/lib/celebrate";
import { KEYS, startTriage, streakLine, summarize, triageReduce, type TriageChoice } from "@/lib/rapid-triage";
import { SoundToggle } from "@/components/sound-toggle";
import { play } from "@/lib/sound";
import { Button, Modal } from "@/components/ui";
import { cn } from "@/lib/cn";

const LABEL: Record<"dispute" | "confirm" | "snooze" | "dismiss", string> = { dispute: "Saved under Disputes", confirm: "Marked as wrong", snooze: "Hidden here for 7 days", dismiss: "Marked as fine" };

/** The one "check these" button: opens a card-by-card review of findings with no decision yet. Shows `fallback` when there are none. */
export function TriageButton({ className, fallback = null, label }: { className?: string; fallback?: React.ReactNode; label?: string }) {
  const { state, audits } = useAudited();
  const snoozed = useSnoozed();
  const waiting = useMemo(() => actionQueue(state, audits).filter((q) => triageable(state, q.finding, snoozed)), [state, audits, snoozed]);
  const [deck, setDeck] = useState<QueueItem[] | null>(null); // fixed while open, so progress never jumps
  return (
    <>
      {waiting.length > 0 ? <Button variant="primary" className={cn("detent", className)} onClick={() => setDeck(waiting)}><ListChecks className="size-4" aria-hidden />{label ?? "Check problems"}</Button> : fallback}
      <Modal open={deck !== null} onClose={() => setDeck(null)} title="Check problems">
        {deck && <Deck items={deck} onClose={() => setDeck(null)} />}
      </Modal>
    </>
  );
}

function Deck({ items, onClose }: { items: QueueItem[]; onClose: () => void }) {
  const [tri, setTri] = useState(() => startTriage(items.map((q) => ({ id: q.finding.id, amount: q.finding.amountAtRisk, currency: q.invoice.currency }))));
  const [changed, setChanged] = useState<boolean[]>([]); // whether each decision altered saved data, so Undo only reverts what it did
  const [back, setBack] = useState(false);
  const at = tri.log.length, item = items[at], sum = summarize(tri);
  const last = tri.log[at - 1]?.choice;
  const LAST: Record<TriageChoice, string> = { approve: LABEL.dismiss, dispute: LABEL.dispute, confirm: LABEL.confirm, snooze: LABEL.snooze };

  function choose(choice: TriageChoice) {
    if (!item) return;
    const next = triageReduce(tri, { type: choice });
    if (next === tri) return;
    const { finding: f, invoice: i } = item;
    const before = getSnapshotState();
    if (choice === "dispute") actions.addRecovery({ vendorId: i.vendorId, vendorName: i.vendorName, invoiceId: i.id, findingId: f.id, title: f.title, amount: f.amountAtRisk, currency: i.currency, notes: "" });
    else if (choice === "snooze") { const d = new Date(`${today()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 7); setSnoozed(f.id, d.toISOString().slice(0, 10)); }
    else actions.setDecision(f.id, choice === "confirm" ? "confirmed" : "dismissed");
    haptic(8); setBack(false);
    const after = summarize(next);
    play(choice === "approve" || choice === "confirm" ? "approve" : choice);
    if (after.inboxZero) { play("zero"); celebrate({ kind: "step", message: "Every flagged item is decided" }); }
    setChanged([...changed, getSnapshotState() !== before]);
    setTri(next);
  }
  function undo() {
    const prev = tri.log[at - 1];
    if (!prev) return;
    if (prev.choice === "snooze") setSnoozed(items[at - 1].finding.id, null);
    else if (changed[at - 1]) actions.undo();
    play("undo"); setBack(true); setChanged(changed.slice(0, -1)); setTri(triageReduce(tri, { type: "undo" }));
  }
  // Keyboard-first: A approve, D dispute, S snooze, Z undo. Typing in a field is never hijacked.
  const keys = useRef({ choose, undo });
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { keys.current = { choose, undo }; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || isTypingTarget(e.target) || [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].some((d) => !d.contains(root.current))) return; // another dialog on top owns the keys; the one holding this deck does not
      const act = KEYS[e.key.toLowerCase()];
      if (!act) return;
      e.preventDefault();
      if (act === "undo") keys.current.undo(); else keys.current.choose(act);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div ref={root}>
      <div className="flex items-center justify-between gap-2">
        <p className="num text-sm text-muted-foreground" aria-live="polite">{at} of {items.length} checked{last ? ` · ${LAST[last]}` : ""}</p>
        <SoundToggle className="-my-2" />
      </div>
      <p data-testid="triage-streak" className="num mt-1 text-sm font-semibold text-ok">{streakLine(sum, items[0]?.invoice.currency)}</p>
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
          ) : sum.inboxZero ? (
            <div data-testid="inbox-zero" role="status" className="py-4 text-center">
              <CheckCircle2 className="seal mx-auto size-8 text-ok" aria-hidden />
              <p className="mt-2 font-heading text-lg font-semibold">Inbox Zero · All Bills Verified</p>
              <p className="num mt-1 text-sm text-muted-foreground">{streakLine(sum, items[0]?.invoice.currency)}. Every flagged item is decided.</p>
            </div>
          ) : <p className="py-4 text-center text-sm font-semibold">All {items.length} checked{sum.snoozed ? `, ${sum.snoozed} hidden for 7 days` : ""}.</p>}
        </motion.div>
      </AnimatePresence>
      {item ? (
        <div className="mt-3 grid grid-cols-2 gap-2.5 px-1">
          <Button variant="primary" className="detent col-span-2 w-full px-5" aria-keyshortcuts="D" disabled={!D(item.finding.amountAtRisk).gt(0)} onClick={() => choose("dispute")}><MailPlus className="size-4" aria-hidden />Ask for money back<Kbd>D</Kbd></Button>
          <Button className="detent w-full px-4" onClick={() => choose("confirm")}><Check className="size-4" aria-hidden />Yes, this is wrong</Button>
          <Button className="detent w-full px-4" aria-keyshortcuts="S" onClick={() => choose("snooze")}><Clock3 className="size-4" aria-hidden />Decide later<Kbd>S</Kbd></Button>
          <Button className="detent w-full px-4" aria-keyshortcuts="A" onClick={() => choose("approve")}><X className="size-4" aria-hidden />This is fine<Kbd>A</Kbd></Button>
        </div>
      ) : <Button variant="primary" className="detent mt-3 w-full" onClick={onClose}>Done</Button>}
      {item && <p className="mt-2 text-center text-xs text-muted-foreground">Nothing is sent. “Ask for money back” saves a case under Disputes.</p>}
      <Button className="mt-2 w-full" disabled={!at} aria-keyshortcuts="Z" onClick={undo}><Undo2 className="size-4" aria-hidden />Undo<Kbd>Z</Kbd></Button>
    </div>
  );
}

const Kbd = ({ children }: { children: string }) => <kbd aria-hidden className="ml-1 hidden rounded border border-current/30 px-1 text-[10px] leading-4 opacity-70 sm:inline">{children}</kbd>;
