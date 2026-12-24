"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ScanSearch } from "lucide-react";
import { CopyProof } from "@/components/copy-proof";
import { Button, Modal, Pill } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { CATCH_META, catchKind } from "@/lib/catch-kinds";
import { useAudited } from "@/lib/data/hooks";
import { actions } from "@/lib/data/store";
import { DECISION_FOR, planBulk, rankFindings, type BulkKind } from "@/lib/findings-queue";
import { flaggedQueue, reviewKey } from "@/lib/flagged-review";
import { isTypingTarget } from "@/lib/keys";
import { proofFor, varianceLine } from "@/lib/proof";
import { findingHref } from "@/lib/private-ref";

type Decide = Exclude<BulkKind, "export">;
const DONE: Record<string, string> = { confirmed: "Approved", held: "On hold", dismissed: "Dismissed" };

export function FlaggedReviewButton() {
  const { state, audits } = useAudited();
  const [ids, setIds] = useState<string[] | null>(null); // fixed while open, so the position never jumps as findings are decided
  const waiting = flaggedQueue(state, audits);
  if (!waiting.length && !ids) return null;
  return (
    <>
      <Button className="mt-3" onClick={() => setIds(waiting.map((i) => i.id))}><ScanSearch className="size-4" aria-hidden />Review flagged one by one</Button>
      <Modal open={ids !== null} onClose={() => setIds(null)} title="Flagged review">
        {ids && <Review ids={ids} onClose={() => setIds(null)} />}
      </Modal>
    </>
  );
}

function Review({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const { state, audits } = useAudited();
  const [at, setAt] = useState(0);
  const [notice, setNotice] = useState("");
  const all = rankFindings(state, audits, "all").flatMap((l) => l.items);
  const it = all.find((i) => i.id === ids[at]);
  const inv = it && state.invoices.find((i) => i.id === it.invoiceId);
  const step = (by: number) => { setNotice(""); setAt((n) => Math.max(0, Math.min(ids.length - 1, n + by))); };
  const decide = (kind: Decide) => {
    if (!it) return;
    const p = planBulk([it], new Set([it.id]), kind);
    if (!p.ids.length) { setNotice(p.skipped[0]?.why ?? "Nothing to change."); return; }
    actions.bulkDecide(p.ids, DECISION_FOR[kind]);
    step(1);
  };
  const act = useRef({ step, decide });
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { act.current = { step, decide }; });
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ([...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].some((d) => !d.contains(root.current))) return; // a dialog on top owns the keys
      const k = reviewKey(e, isTypingTarget(e.target));
      if (!k) return;
      e.preventDefault();
      if (k.type === "step") act.current.step(k.by); else act.current.decide(k.kind);
    };
    window.addEventListener("keydown", on, true); // capture: the dialog stops arrow keys from bubbling
    return () => window.removeEventListener("keydown", on, true);
  }, []);

  const f = it?.finding;
  return (
    <div ref={root} data-testid="flagged-review">
      <p className="num text-sm text-muted-foreground" aria-live="polite">{at + 1} of {ids.length}{it && DONE[it.decision] ? ` · ${DONE[it.decision]}` : ""}</p>
      {it && f && inv ? (
        <div className="mt-2 rounded-xl bg-muted/60 p-4">
          <div className="flex flex-wrap gap-1.5"><Pill tone="info" title={CATCH_META[catchKind(f)].means}>{CATCH_META[catchKind(f)].label}</Pill><Pill>{f.confidence} confidence</Pill></div>
          <p className="mt-2 text-sm font-semibold">{f.title}</p>
          <p className="text-xs text-muted-foreground">{it.vendorName} {it.number}</p>
          <p className="num mt-2 font-heading text-2xl font-semibold text-warn">{formatMoney(f.amountAtRisk, it.currency)} <span className="text-sm font-normal text-muted-foreground">at stake</span></p>
          <p className="num mt-2 text-sm font-medium">{varianceLine(f, inv)}</p>
          <p className="mt-1 text-xs text-muted-foreground">{proofFor(f, inv).atStakeNote}</p>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <CopyProof key={f.id} f={f} inv={inv} />
            <Link href={findingHref(it.invoiceId, f.id)} onClick={onClose} className="inline-flex min-h-11 items-center text-sm font-medium text-primary">Open the bill</Link>
          </div>
        </div>
      ) : <p className="mt-3 text-sm text-muted-foreground">This finding no longer exists.</p>}
      <p className="mt-2 min-h-4 text-xs text-warn" role="status">{notice}</p>
      <div className="mt-1 grid grid-cols-3 gap-2">
        <Button variant="primary" disabled={!it} aria-keyshortcuts="C" onClick={() => decide("confirm")}>Approve</Button>
        <Button disabled={!it} aria-keyshortcuts="H" onClick={() => decide("hold")}>Hold</Button>
        <Button disabled={!it} aria-keyshortcuts="D" onClick={() => decide("dismiss")}>Dismiss</Button>
        <Button disabled={at === 0} onClick={() => step(-1)}><ChevronLeft className="size-4" aria-hidden />Back</Button>
        <Button onClick={onClose}>Close</Button>
        <Button disabled={at >= ids.length - 1} onClick={() => step(1)}>Next<ChevronRight className="size-4" aria-hidden /></Button>
      </div>
      <p className="mt-2 text-center text-xs text-muted-foreground">← → or J K move · C approve · H hold · D dismiss · Esc close. Nothing is sent.</p>
    </div>
  );
}
