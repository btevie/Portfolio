"use client";
import { QueueTabs } from "@/components/queue-tabs";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ListChecks } from "lucide-react";
import { BulkBar, RowCheck, useSelection, type BulkAction } from "@/components/bulk-bar";
import { buttonClass, Card, EmptyState, LinkButton, PageHeader, Pill, PillTabs } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import { actions } from "@/lib/data/store";
import { downloadBlob } from "@/lib/download";
import { createUndoMemory } from "@/lib/queue-history";
import { todayISO } from "@/lib/calendar-date";
import { useUrlParam } from "@/lib/url-state";
import { DECISION_FOR, nextStep, planBulk, queueCsv, queueKey, rankFindings, type BulkKind, type QueueItem, type QueueView } from "@/lib/findings-queue";
import { isTypingTarget } from "@/lib/keys";
import { varianceLine } from "@/lib/proof";
import { CATCH_META, catchKind } from "@/lib/catch-kinds";
import { CuePills } from "@/components/hidden-findings";
import { isHidden, refsOf, scanTiers, trapOf, type ScanTier } from "@/lib/hidden-findings";
import { FlaggedReviewButton } from "@/components/flagged-review";
import { cn } from "@/lib/cn";
import { BestUseOfTime } from "@/components/smart-hints";
import { findingHref } from "@/lib/private-ref";

const VIEWS = [{ value: "decide" as const, label: "Decide now" }, { value: "held" as const, label: "On hold" }, { value: "all" as const, label: "All" }];
const WORDS: Record<Exclude<BulkKind, "export">, { label: string; ask: string; done: string }> = {
  confirm: { label: "Approve", ask: "marked as real errors. This only records your view: nothing is sent to anyone.", done: "approved" },
  hold: { label: "Hold", ask: "put on hold. They leave this list until you take them off hold.", done: "held" },
  dismiss: { label: "Dismiss", ask: "dismissed as fine. You can undo this straight afterwards.", done: "dismissed" },
};

/** Every open finding on every bill, ranked by amount at stake × confidence, one lane per currency. */
export function FindingsQueue() {
  const { state, audits } = useAudited();
  // The view and the approved toggle live in the address bar, so a reload or a shared link comes back to the same list.
  const [view, setView] = useUrlParam<QueueView>("view", ["decide", "held", "all"], "decide");
  const [shown, setShown] = useUrlParam<"approved" | "">("show", ["approved", ""], "");
  const showApproved = shown === "approved", setShowApproved = (on: boolean) => setShown(on ? "approved" : "");
  const tuck = view === "decide" && !showApproved;
  const today = todayISO();
  // Checks that flag the same charge are one card; recent bills and larger findings rank higher.
  const ropts = useMemo(() => ({ fold: true, today }), [today]);
  const lanes = useMemo(() => rankFindings(state, audits, view, tuck, ropts), [state, audits, view, tuck, ropts]);
  // Approved findings are decided, so Decide now keeps them behind a toggle.
  const approved = useMemo(() => (view === "decide" ? rankFindings(state, audits, "decide", false, ropts).flatMap((l) => l.items).filter((i) => i.decision === "confirmed").length : 0), [state, audits, view, ropts]);
  // Undo memory for this screen: what the decisions were before each keyboard or bulk change. Held in one mutable box so handlers always see the latest.
  const [mem] = useState(createUndoMemory);
  useEffect(() => { mem.sync(state.decisions); }, [mem, state.decisions]);
  /** Decide and remember what each finding was, so Z can put exactly those back. */
  const decide = (kind: Exclude<BulkKind, "export">, ids: string[]) => {
    mem.record(`${ids.length} ${WORDS[kind].done}`, ids, DECISION_FOR[kind]);
    actions.bulkDecide(ids, DECISION_FOR[kind]);
  };
  const items = useMemo(() => lanes.flatMap((l) => l.items), [lanes]);
  const sel = useSelection(items.map((i) => i.id));
  const byInvoice = useMemo(() => new Map(state.invoices.map((i) => [i.id, i])), [state.invoices]);
  const itemsRef = useRef(items); useEffect(() => { itemsRef.current = items; }, [items]);
  const selRef = useRef(sel); useEffect(() => { selRef.current = sel; }, [sel]);
  const [notice, setNotice] = useState("");

  const exportRows = (ids: ReadonlySet<string>) => { downloadBlob(queueCsv(itemsRef.current, ids, state.invoices), "overbill-findings.csv", "text/csv"); setNotice(`${ids.size} finding${ids.size === 1 ? "" : "s"} exported.`); };
  const runKind = (kind: Exclude<BulkKind, "export">, ids: string[]) => { decide(kind, ids); setNotice(`${ids.length} ${WORDS[kind].done}. Undo is in the message at the bottom.`); sel.clear(); };

  const plans = (["confirm", "hold", "dismiss", "export"] as const).map((k) => planBulk(items, sel.ids, k));
  const bulk: BulkAction[] = [
    ...plans.filter((p) => p.kind !== "export").map((p): BulkAction => {
      const k = p.kind as Exclude<BulkKind, "export">;
      return { id: k, label: WORDS[k].label, count: p.ids.length, confirm: `${p.ids.length} finding${p.ids.length === 1 ? "" : "s"} will be ${WORDS[k].ask}${p.skipped.length ? ` ${p.skipped.length} left alone: ${[...new Set(p.skipped.map((s) => s.why.toLowerCase()))].join(", ")}.` : ""}`, run: () => runKind(k, p.ids) };
    }),
    { id: "export", label: "Export CSV", count: plans[3].ids.length, run: () => exportRows(new Set(plans[3].ids)) },
  ];

  // Single keys: x selects the focused row; c / h / d / e act on the ticked rows, or on the focused row when none are ticked.
  // j / k / Enter come from the shared list handler. Nothing fires while typing, in a menu or while a dialog is open.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const act = queueKey(e, { typing: isTypingTarget(e.target), dialogOpen: !!document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"][data-open]') });
      if (!act) return;
      const rows = [...document.querySelectorAll<HTMLElement>("[data-queue-id]")].filter((r) => r.offsetParent !== null);
      const here = rows.findIndex((r) => r === document.activeElement || r.contains(document.activeElement));
      const id = here >= 0 ? rows[here].dataset.queueId! : null, s = selRef.current;
      if (act.type === "undo") {
        const u = mem.undo();
        if (!u) { setNotice("Nothing to undo here."); return; }
        e.preventDefault();
        actions.restoreDecisions(u.entries);
        setNotice(`Undone: ${u.label}.${u.skipped.length ? ` ${u.skipped.length} left as you changed them since.` : ""}`);
        return;
      }
      if (act.type === "all") { e.preventDefault(); s.all(); return; }
      if (act.type === "clear") { if (s.ids.size) { e.preventDefault(); s.clear(); } return; }
      if (act.type === "select") { if (id) { e.preventDefault(); s.toggle(id); } return; }
      if (s.ids.size) { const b = document.querySelector<HTMLElement>(`[data-bulk="${act.kind}"]`); if (b && !(b as HTMLButtonElement).disabled) { e.preventDefault(); b.click(); } return; }
      if (!id) return;
      e.preventDefault();
      const one = new Set([id]);
      if (act.kind === "export") { downloadBlob(queueCsv(itemsRef.current, one, state.invoices), "overbill-findings.csv", "text/csv"); return; }
      const p = planBulk(itemsRef.current, one, act.kind);
      if (!p.ids.length) { setNotice(p.skipped[0]?.why ?? "Nothing to change."); return; }
      mem.record(`${p.ids.length} ${WORDS[act.kind].done}`, p.ids, DECISION_FOR[act.kind]);
      actions.bulkDecide(p.ids, DECISION_FOR[act.kind]);
      setNotice(`${p.ids.length} ${WORDS[act.kind].done}. Press Z to undo.`);
      requestAnimationFrame(() => { const next = [...document.querySelectorAll<HTMLElement>("[data-queue-id]")]; next[Math.min(here, next.length - 1)]?.focus(); });
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [state.invoices, mem]);

  const total = items.length;
  return (
    <div>
      <PageHeader title="All findings" description="Every open finding on every bill, biggest and most certain first. Each currency has its own list, and amounts are never added across currencies." />
      <QueueTabs current="/findings" />
      <BestUseOfTime currency={state.settings.currency} />
      <PillTabs id="queue-view" label="Show" value={view} onChange={(v) => { setView(v); sel.clear(); }} items={VIEWS} />
      <FlaggedReviewButton />
      {total > 0 && <BulkBar selected={sel.ids.size} total={total} onAll={sel.all} onClear={sel.clear} actions={bulk} />}
      <p className="sr-only" role="status" aria-live="polite">{notice}</p>
      {total > 0 && <p className="mt-2 text-xs text-muted-foreground">Keys: J/K move · X tick · C approve · H hold · D dismiss · Z undo · E export · Shift+A tick all · Esc clear</p>}
      {view === "decide" && approved > 0 && <button type="button" aria-pressed={showApproved} onClick={() => setShowApproved(!showApproved)} className="mt-3 min-h-11 cursor-pointer text-sm font-semibold text-primary hover:underline">{showApproved ? "Hide" : "Show"} {approved} approved</button>}
      {total === 0 ? (
        <EmptyState icon={ListChecks} title={view === "held" ? "Nothing on hold" : approved ? "All decided" : "No open findings"} action={view === "held" || approved ? undefined : <LinkButton href="/invoices/new" variant="primary">Check a bill</LinkButton>}>{view === "held" ? "Findings you hold wait here until you take them off hold." : approved ? "Everything left is approved. Show it above to start disputes." : "A bill with something wrong lists it here."}</EmptyState>
      ) : lanes.map((lane) => { const tiers = scanTiers(lane.items), hidden = lane.items.filter((i) => isHidden(i.finding)).length; return (
        <section key={lane.currency} aria-label={`${lane.currency} findings`} className="mt-5">
          <h2 className="flex items-baseline justify-between gap-3 font-heading text-base font-semibold"><span>{lane.currency} · {lane.items.length} finding{lane.items.length === 1 ? "" : "s"}{hidden > 0 && <span data-testid="lane-hidden" className="ml-2 text-xs font-medium text-warn">{hidden} hidden</span>}</span><span className="num text-sm text-muted-foreground">{formatMoney(lane.atStake, lane.currency)} at stake</span></h2>
          <ul className="mt-2 space-y-4">
            {lane.items.map((it, n) => <Row key={it.id} it={it} tier={tiers.get(it.id) ?? "standard"} rank={n + 1} onApprove={() => actions.bulkDecide([it.id], "confirmed")} checked={sel.ids.has(it.id)} onToggle={() => sel.toggle(it.id)} proof={byInvoice.get(it.invoiceId) ? varianceLine(it.finding, byInvoice.get(it.invoiceId)!) : ""} />)}
          </ul>
        </section>
      ); })}
    </div>
  );
}

function Row({ it, tier, rank, checked, onToggle, proof, onApprove }: { it: QueueItem; tier: ScanTier; rank: number; checked: boolean; onToggle: () => void; proof: string; onApprove: () => void }) {
  const f = it.finding, next = nextStep(it);
  return (
    <li data-nav-row data-queue-id={it.id} data-tier={tier} tabIndex={-1} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Card className={cn("flex items-start gap-1 p-2 pr-4", tier === "top" && "shadow-[inset_4px_0_0_var(--color-bad)]", tier === "quiet" && "bg-transparent", checked && "ring-2 ring-primary/50")}>
        <RowCheck checked={checked} onChange={onToggle} label={`Select ${f.title} on ${it.vendorName} ${it.number}`} />
        <div className="min-w-0 flex-1 py-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="num text-xs text-muted-foreground">#{rank}</span>
            <Pill tone="info" title={CATCH_META[catchKind(f)].means}>{CATCH_META[catchKind(f)].label}</Pill>
            <Pill tone={f.classification === "LIKELY_ERROR" ? "bad" : "warn"}>{f.classification === "LIKELY_ERROR" ? "Likely error" : "Review"}</Pill>
            <Pill title="How sure the rule is">{f.confidence} confidence</Pill>
            {it.decision === "held" && <Pill tone="warn">On hold</Pill>}
            {it.decision === "confirmed" && <Pill tone="bad">Approved</Pill>}
            {it.hasCase && <Pill tone="info">Dispute running</Pill>}
            {it.alsoIds.length > 0 && <Pill tone="info" title="Several checks flagged this same charge; a decision here covers all of them.">{it.independent >= 2 ? `${it.independent} independent checks agree` : `${it.alsoIds.length + 1} checks, same evidence`}</Pill>}
            {tier === "top" && <Pill tone="bad" title="A large share of what is at stake in this list, or a payee-account change">Look first</Pill>}
          </div>
          <CuePills trap={trapOf(f)} refs={refsOf(f)} className="mt-1" />
          <Link href={findingHref(it.invoiceId, f.id)} className="mt-1 block min-h-11 text-sm font-semibold hover:underline">{f.title}<span className="block text-xs font-normal text-muted-foreground">{it.vendorName} {it.number}</span></Link>
          {proof && <p className="num text-xs text-muted-foreground">{proof}</p>}
        </div>
        <div className="shrink-0 py-1.5 text-right"><p title={it.weightNote} className={cn("num font-heading text-base font-semibold", tier === "top" ? "text-bad" : tier === "quiet" && "text-muted-foreground")}>{formatMoney(f.amountAtRisk, it.currency)}</p><p className="num text-xs text-muted-foreground" title="Amount at stake × confidence weight">score {it.score.replace(/\.?0+$/, "")}</p>
          {next.kind === "approve"
            ? <button type="button" onClick={onApprove} className={cn(buttonClass("primary", "sm"), "mt-2")}>{next.label}</button>
            : <Link href={findingHref(it.invoiceId, f.id)} className={cn(buttonClass("primary", "sm"), "mt-2")}>{next.label}</Link>}</div>
      </Card>
    </li>
  );
}
