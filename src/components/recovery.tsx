"use client";
import { useBusinessTools } from "@/lib/prefs";
import { stillClaimed } from "@/lib/recovery";
import { useAudited } from "@/lib/data/hooks";
import { DisputeOutcomes } from "@/components/insights-panels";
import { downloadBlob, openBlobInTab } from "@/lib/download";
import { SavingsCard } from "@/components/savings-card";
import { WinsReport } from "@/components/wins-report";
import { YearCatches } from "@/components/year-catches";
import { SelectMenu } from "@/components/ui/select-menu";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { AlertCircle, ArrowRight, Check, ChevronLeft, ChevronRight, Clock3, MessageCircle, PiggyBank, RotateCcw, type LucideIcon } from "lucide-react";
import { D, formatMoney, isValidDecimal } from "@/lib/audit/money";
import { pendingCreditNote, recoveryStats, today } from "@/lib/data/selectors";
import { Textarea } from "@/components/ui/textarea";
import { CaseDetail } from "@/components/recovery-case";
import { nextAction, caseAging, caseFigures } from "@/lib/recovery";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { actions, useAppState } from "@/lib/data/store";
import { ClawbackWatch } from "@/components/dispute-outcome-panel";
import { CaseChainPanel } from "@/components/odds/case-chain-panel";
import { cn } from "@/lib/cn";
import { loopStage, pendingWithVendor } from "@/lib/loop";
import { LoopSteps } from "@/components/loop-steps";
import { AnimatePresence, motion } from "framer-motion";
import { fmtDate } from "@/lib/format";
import { VendorMark } from "@/components/vendor-mark";
import { CountUpMoney } from "@/components/count-up";
import { CycleAnalytics } from "@/components/quant/deep-analysis";
import type { RecoveryRecord, RecoveryStatus } from "@/lib/types";
import { savingsReportHtml } from "@/lib/report";
import { auditAll, stakeSplit } from "@/lib/data/selectors";
import { SavedViews } from "@/components/saved-views";
import { BulkBar, RowCheck, useSelection } from "@/components/bulk-bar";
import { canDismissCase, canMarkDisputed, casesCsv } from "@/lib/bulk";
import { followUpState } from "@/lib/follow-up";
import { amountOrRaw } from "@/lib/parse-guards";
import { usePrinting } from "@/lib/print";
import { Button, Card, Disclosure, EmptyState, Field, fieldClass, LinkButton, Modal, SPRING } from "@/components/ui";
import { ContinueOn } from "@/components/continue-on";
import { CREDIT_WAIT_NUDGE, creditWaits } from "@/lib/dispute-credit-wait";

/** Credits and refunds the vendor promised and has not delivered, oldest first. Shows nothing until there is one. */
function CreditWaitList({ records }: { records: RecoveryRecord[] }) {
  const day = today();
  const waits = useMemo(() => creditWaits(records, day), [records, day]);
  if (!waits.length) return null;
  const aged = waits.filter((w) => w.band !== "waiting").length;
  return (
    <Disclosure className="mb-4 ring-1 ring-line" title={`Waiting on a credit or refund (${waits.length})`} subtitle={aged ? `${aged} promised more than ${CREDIT_WAIT_NUDGE} days ago` : "Promised, not received yet"} defaultOpen={aged > 0}>
      <ul data-testid="credit-waits" className="divide-y divide-border/60 text-sm">
        {waits.map((w) => (
          <li key={w.id}>
            <Link href={`/disputes?case=${w.id}`} className="group block py-3 first:pt-0">
              <span className="flex items-baseline justify-between gap-3"><span className="min-w-0 break-words font-medium group-hover:underline">{w.vendorName}</span><span className="num shrink-0 font-semibold">{formatMoney(w.owed, w.currency)}</span></span>
              <span className="mt-0.5 block text-muted-foreground">{w.title}</span>
              <span className={cn("mt-0.5 block text-xs", w.band === "overdue" ? "font-medium text-bad" : w.band === "aging" ? "font-medium text-warn" : "text-muted-foreground")}>{w.days} day{w.days === 1 ? "" : "s"} since the promise</span>
            </Link>
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}

/** One click to the next stage. */
const NEXT: Partial<Record<RecoveryStatus, { to: RecoveryStatus; label: string }>> = {
  flagged: { to: "disputed", label: "Mark as disputed" },
  disputed: { to: "vendor_responded", label: "Vendor replied" },
};
/** Steps that involve money are recorded in the case (with an amount and date), never moved with one click. */
const OPEN_CASE: Partial<Record<RecoveryStatus, string>> = { vendor_responded: "Record promise or credit", credit_issued: "Record credit or refund" };

/** What each stage is called in the list, with an icon so the badge never relies on colour. */
const STATE: Record<Exclude<RecoveryStatus, "dismissed">, { label: string; Icon: LucideIcon; badge: string }> = {
  flagged: { label: "Not raised yet", Icon: AlertCircle, badge: "bg-hero text-hero-foreground" },
  disputed: { label: "In review", Icon: Clock3, badge: "bg-selected text-background" },
  vendor_responded: { label: "Vendor replied", Icon: MessageCircle, badge: "bg-selected text-background" },
  credit_issued: { label: "Credit promised", Icon: Clock3, badge: "bg-selected text-background" },
  recovered: { label: "Dispute resolved", Icon: Check, badge: "bg-primary text-primary-foreground" },
};

const FILTERS = [{ value: "all", label: "All", tile: "Disputes" }, { value: "pending", label: "Open", tile: "Open" }, { value: "resolved", label: "Resolved", tile: "Resolved" }] as const;
type Filter = (typeof FILTERS)[number]["value"];

const PAGE_SIZE = 8;

export function Recovery() {
  const business = useBusinessTools();
  const state = useAppState();
  const cur = state.settings.currency;
  const stats = useMemo(() => recoveryStats(state.recovery, cur, state), [state, cur]);
  function openReport(redact: boolean) {
    openBlobInTab(savingsReportHtml(state, auditAll(state), { redact }));
  }
  // Flagged money that has no case behind it: without this, the figures read zero next to a bill showing a possible overcharge.
  const { audits: liveAudits } = useAudited();
  const unfiled = useMemo(() => stakeSplit(state, liveAudits).filter((t) => t.noCase.gt(0)), [state, liveAudits]);
  const [adding, setAdding] = useState(false);
  const sp = useSearchParams();
  const [openId, setOpenId] = useState<string | null>(sp.get("case")); // /recovery?case=<id> opens that case (linked from the invoice finding)
  const [filter, setFilter] = useState<Filter>("all");

  const open = state.recovery.filter((r) => r.status !== "dismissed").sort((a, b) => Number(a.status === "recovered") - Number(b.status === "recovered") || b.updatedAt.localeCompare(a.updatedAt)); // closed cases sink below the ones still needing you
  const dismissed = state.recovery.filter((r) => r.status === "dismissed");
  const groups: Record<Filter, RecoveryRecord[]> = { all: open, pending: open.filter((r) => r.status !== "recovered"), resolved: open.filter((r) => r.status === "recovered") };
  const [lateOnly, setLateOnly] = useState(false);
  const late = open.filter((r) => followUpState(r, today())?.tone === "overdue");
  const matched = lateOnly ? groups[filter].filter((r) => followUpState(r, today())?.tone === "overdue") : groups[filter];
  const printing = usePrinting();
  const sel = useSelection(matched.map((r) => r.id));
  const picked = matched.filter((r) => sel.ids.has(r.id));
  const toDisputed = picked.filter(canMarkDisputed).map((r) => r.id), toDismiss = picked.filter(canDismissCase).map((r) => r.id);
  const cases = (n: number) => `${n} case${n === 1 ? "" : "s"}`;
  const bulkActions = [
    { id: "disputed", label: "Mark disputed", count: toDisputed.length, confirm: `${cases(toDisputed.length)} not yet raised will be marked as disputed.`, run: () => { actions.bulkMoveCases(toDisputed, "disputed"); sel.clear(); } },
    { id: "dismiss", label: "Dismiss cases", count: toDismiss.length, confirm: `${cases(toDismiss.length)} will be dismissed. Cases with promised or received money are left alone.`, run: () => { actions.bulkMoveCases(toDismiss, "dismissed"); sel.clear(); } },
    { id: "export", label: "Export CSV", count: picked.length, run: () => downloadBlob(casesCsv(picked), "overbill-disputes.csv", "text/csv") },
  ];
  // Keep the dispute list to eight cases per page on every screen size.
  const [page, setPage] = useState(1);
  const size = printing ? Math.max(matched.length, 1) : PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(matched.length / size));
  const at = Math.min(page, pages);
  const list = matched.slice((at - 1) * size, at * size);
  const show = (f: Filter) => { setFilter(f); setLateOnly(false); setPage(1); };
  const otherCur = open.filter((r) => r.currency !== cur && r.status !== "recovered");
  const money = (v: { toFixed: (n: number) => string }) => formatMoney(v.toFixed(2), cur);
  const held = pendingWithVendor(state.recovery, state.invoices, cur);

  return (
    <div className="mx-auto max-w-xl lg:max-w-none">
      <div className="mb-4">
        <h1 className="text-3xl font-semibold tracking-tight">Disputes</h1>
        <p className="mt-1 text-sm text-muted-foreground">See what you have asked for and what you got back.</p>
      </div>

      {business && <p className="mb-2 text-sm"><Link href="/reconcile" className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">Check quotes and statements</Link></p>}
      <ClawbackWatch />
      <CaseChainPanel />
      <CreditWaitList records={state.recovery} />
      <div className="grid grid-cols-1 gap-4">
        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
          <div role="group" aria-label="Dispute counts" className={cn("grid grid-cols-3 gap-1 rounded-[1.5rem] bg-muted p-1.5", state.recovery.length === 0 && "lg:col-span-2")}>
            {([FILTERS[0], FILTERS[2], FILTERS[1]] as const).map((f) => (
              <motion.button key={f.value} type="button" aria-pressed={filter === f.value} onClick={() => show(f.value)} whileHover={{ y: -2 }} whileTap={{ scale: 0.96 }}
                transition={SPRING}
                className={cn("relative flex cursor-pointer flex-col items-center justify-center gap-1 rounded-[1.15rem] py-4 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", filter !== f.value && "hover:bg-card/60")}>
                {filter === f.value && <motion.span layoutId="case-tile" aria-hidden className="absolute inset-0 rounded-[1.15rem] bg-card shadow-xs" transition={SPRING} />}
                <span className="num relative font-heading text-4xl leading-none font-medium">{groups[f.value].length}</span>
                <span className="relative text-sm text-muted-foreground">{f.tile}</span>
              </motion.button>
            ))}
          </div>

          {state.recovery.length > 0 && (
            <div role="region" aria-label="Recovery figures" className="flex flex-col justify-between rounded-xl bg-card p-4">
              <dl className="grid grid-cols-2 gap-4">
                <div><dt className="text-xs text-muted-foreground">Money back</dt><dd className="num mt-0.5 font-heading text-2xl font-semibold text-ok"><CountUpMoney value={stats.recovered.toFixed(2)} currency={cur} /></dd></div>
                <div><dt className="text-xs text-muted-foreground">Still to get. Not money in hand</dt><dd className="num mt-0.5 font-heading text-2xl font-semibold"><CountUpMoney value={stats.potential.toFixed(2)} currency={cur} /></dd></div>
              </dl>
              {held.gt(0) && <p className="num mt-3 text-sm font-semibold">{money(held)} promised, not received yet</p>}
              <details className="mt-2 border-t border-border">
                <summary className="min-h-11 cursor-pointer content-center text-sm font-medium">More details</summary>
              <dl aria-label="Potential savings by stage" className="mt-3 space-y-1 text-xs">
                {([["Not raised with the vendor yet", stats.notRaised], ["Disputed with the vendor", stats.disputed], ["Credit promised, not received", stats.promisedOutstanding]] as const).map(([label, v]) => <div key={label} className="flex justify-between gap-3"><dt className="text-muted-foreground">{label}</dt><dd className="num font-medium">{money(v)}</dd></div>)}
              </dl>
              <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">
                {(stats.recovered.gt(0) ? `${formatMoney(stats.received, cur)} refunded, ${formatMoney(stats.applied, cur)} credit applied. ` : "") + (pendingCreditNote(stats, (d) => formatMoney(d, cur)) ?? "Only what you mark as received.")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {stats.resolved ? `${stats.won} of ${stats.resolved} closed cases paid out` : "No closed cases yet"}{stats.pendingCreditCount ? `, ${stats.pendingCreditCount} credit pending, not counted` : ""}.
              </p>
              <div className="mt-2 flex flex-wrap gap-x-4">
                <button type="button" onClick={() => openReport(false)} className="min-h-11 cursor-pointer text-sm font-semibold text-primary">Savings report</button>
                <button type="button" onClick={() => openReport(true)} title="Vendor names and case titles are hidden" className="min-h-11 cursor-pointer text-sm font-semibold text-primary">Share-safe report</button>
              </div>
              </details>
            </div>
          )}

          {unfiled.length > 0 && (
            <div role="note" className="flex items-center gap-3 rounded-xl bg-card p-4 lg:col-span-2" data-testid="unfiled-note">
              <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-hero text-hero-foreground"><AlertCircle className="size-5" /></span>
              <p className="min-w-0 flex-1 text-sm"><span className="num block font-heading text-lg font-semibold">{unfiled.map((t) => formatMoney(t.noCase.toFixed(2), t.currency)).join(", ")}</span><span className="text-muted-foreground">Not disputed yet.</span></p>
              <LinkButton href="/invoices?status=attention" size="sm">Review<span className="sr-only"> those bills</span></LinkButton>
            </div>
          )}

          {otherCur.length > 0 && (
            <p role="note" className="rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground lg:col-span-2">
              {otherCur.length} open case{otherCur.length === 1 ? " is" : "s are"} in other currencies, so {otherCur.length === 1 ? "it isn't" : "they aren't"} in the {cur} totals: {[...new Set(otherCur.map((r) => r.currency))].map((c) => `${formatMoney(otherCur.filter((r) => r.currency === c).reduce((t, r) => t.plus(stillClaimed(r).left), D(0)), c)}`).join(", ")}. Overbill never converts currencies.
            </p>
          )}
        </div>

        <div className="empty:hidden"><CycleAnalytics /></div>

        <section aria-labelledby="history-h" className="mt-2 min-w-0">
          <div className="flex min-h-11 items-center justify-between gap-3">
            <h2 id="history-h" className="text-lg font-semibold">Dispute history</h2>
            <div className="hidden items-center gap-2 lg:flex">
              <Button variant={state.recovery.length === 0 ? "secondary" : "primary"} className={state.recovery.length === 0 ? undefined : "bg-selected text-background hover:bg-selected/90"} onClick={() => setAdding(true)}>Make a dispute</Button>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Filter disputes" className="flex gap-2">
            {FILTERS.map((f) => (
              <motion.button key={f.value} type="button" aria-pressed={filter === f.value} onClick={() => show(f.value)} whileTap={{ scale: 0.94 }}
                className={cn("relative min-h-11 min-w-20 cursor-pointer rounded-full px-5 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", filter === f.value ? "text-btn-ink" : "bg-card hover:bg-muted")}>
                {filter === f.value && <motion.span layoutId="case-filter" aria-hidden className="absolute inset-0 rounded-full bg-selected" transition={SPRING} />}
                <span className="relative">{f.label}</span></motion.button>
            ))}
          </div>
          {state.recovery.length > 0 && (
            <div data-no-print className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {(late.length > 0 || lateOnly) && <button type="button" aria-pressed={lateOnly} onClick={() => { setLateOnly(!lateOnly); setPage(1); }} className={cn("min-h-11 cursor-pointer rounded-full px-4 text-sm font-semibold ring-1 ring-bad-line", lateOnly ? "bg-bad text-background" : "bg-bad-bg text-bad")}>Overdue follow-ups ({late.length})</button>}
              <SavedViews scope="disputes" current={{ filter: filter === "all" ? "" : filter, late: lateOnly ? "1" : "" }} onApply={(f) => { setFilter(FILTERS.find((x) => x.value === f.filter)?.value ?? "all"); setLateOnly(f.late === "1"); setPage(1); }} />
              <button type="button" aria-pressed={sel.on} onClick={sel.toggleMode} className="ml-auto min-h-11 cursor-pointer rounded-full px-3 text-sm font-semibold text-primary">{sel.on ? "Done selecting" : "Select"}</button>
            </div>
          )}
          </div>
          {sel.on && <BulkBar selected={picked.length} total={matched.length} onAll={sel.all} onClear={sel.clear} actions={bulkActions} />}

          {state.recovery.length === 0 ? (
            <Card className="mt-4"><EmptyState compact icon={PiggyBank} title="Nothing to recover yet" action={<LinkButton href="/invoices/new" variant="primary">Check a bill</LinkButton>}>When a bill looks wrong, make a dispute and follow it here until the money is back.</EmptyState></Card>
          ) : list.length === 0 ? (
            <div className="mt-3 space-y-3 rounded-xl bg-card px-4 py-6"><p className="text-center text-sm text-muted-foreground">{lateOnly ? "No overdue follow-ups here." : `No ${filter === "resolved" ? "resolved" : "open"} disputes.`}</p><ContinueOn bare title="Try this instead" steps={[...(lateOnly ? [{ id: "all-open", label: "Show every case in this list", count: groups[filter].length, onClick: () => setLateOnly(false) }] : []), ...(filter !== "all" && groups.all.length ? [{ id: "all", label: "Show all disputes", count: groups.all.length, onClick: () => show("all") }] : []), ...(filter === "resolved" && groups.pending.length ? [{ id: "pending", label: "See your open disputes", count: groups.pending.length, onClick: () => show("pending") }] : []), ...(filter === "pending" && groups.resolved.length ? [{ id: "resolved", label: "Look back at closed cases", count: groups.resolved.length, onClick: () => show("resolved") }] : []), { id: "upload", label: "Check another bill", href: "/invoices/new" }].slice(0, 3)} /></div>
          ) : (
            <div className="mt-4 rounded-xl bg-card px-4">
              <ul aria-label="Cases" className="divide-y divide-border">
                <AnimatePresence mode="popLayout" initial={false}>{list.map((r) => <CaseRow key={r.id} r={r} onOpen={() => setOpenId(r.id)} select={sel.on ? <RowCheck checked={sel.ids.has(r.id)} onChange={() => sel.toggle(r.id)} label={`Select case ${r.title}`} /> : null} />)}</AnimatePresence>
              </ul>
              {pages > 1 && (
                <nav aria-label="History pages" className="flex items-center justify-between gap-3 border-t border-border py-2">
                  <p className="num text-xs text-muted-foreground" aria-live="polite">{(at - 1) * size + 1}–{Math.min(at * size, matched.length)} of {matched.length}</p>
                  <div className="flex items-center gap-1">
                    <button type="button" aria-label="Previous page" disabled={at === 1} onClick={() => setPage(at - 1)} className="grid size-11 cursor-pointer place-items-center rounded-full hover:bg-muted disabled:cursor-default disabled:opacity-35"><ChevronLeft className="size-4" aria-hidden /></button>
                    {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
                      <button key={n} type="button" aria-label={`Page ${n}`} aria-current={n === at ? "page" : undefined} onClick={() => setPage(n)} className={cn("num size-11 cursor-pointer rounded-full text-sm font-semibold", n === at ? "bg-selected text-background" : "hover:bg-muted")}>{n}</button>
                    ))}
                    <button type="button" aria-label="Next page" disabled={at === pages} onClick={() => setPage(at + 1)} className="grid size-11 cursor-pointer place-items-center rounded-full hover:bg-muted disabled:cursor-default disabled:opacity-35"><ChevronRight className="size-4" aria-hidden /></button>
                  </div>
                </nav>
              )}
            </div>
          )}

          {dismissed.length > 0 && (
            <Disclosure className="mt-4" title="Dismissed" subtitle="Cases that turned out to be fine" aside={<span className="num text-sm text-muted-foreground">{dismissed.length}</span>}>
              <ul className="divide-y divide-line">
                {dismissed.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <button type="button" onClick={() => setOpenId(r.id)} className="min-w-0 cursor-pointer text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="block break-words text-sm font-medium">{r.title}</span>
                      <span className="num block truncate text-xs text-muted-foreground">{r.vendorName}, {formatMoney(r.amount, r.currency)}</span>
                    </button>
                    <Button size="sm" onClick={() => actions.updateRecovery(r.id, { status: "flagged" })}><RotateCcw className="size-3.5" aria-hidden />Reopen</Button>
                  </li>
                ))}
              </ul>
            </Disclosure>
          )}

          <div className="mt-4 lg:hidden"><MakeButton onClick={() => setAdding(true)} /></div>
        </section>

        <div className="empty:hidden [&>section]:mb-0"><SavingsCard /></div>
        <div className="empty:hidden"><YearCatches /></div>
        <div className="empty:hidden"><WinsReport /></div>
        <div className="empty:hidden"><DisputeOutcomes /></div>
      </div>

      <CaseSheet id={openId} onOpen={setOpenId} onClose={() => setOpenId(null)} />
      <Modal open={adding} onClose={() => setAdding(false)} title="Make a dispute"><AddForm onDone={() => setAdding(false)} /></Modal>
    </div>
  );
}

function MakeButton({ onClick }: { onClick: () => void }) {
  return <button type="button" onClick={onClick} className="w-full cursor-pointer rounded-[1.25rem] bg-selected py-4 text-base font-semibold text-background outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]">Make a dispute</button>;
}

/** One dispute: vendor mark with a status badge, who and what, amount and when. The next step sits right under it. */
function CaseRow({ r, onOpen, select }: { r: RecoveryRecord; onOpen: () => void; select?: React.ReactNode }) {
  const follow = followUpState(r, today());
  const status = r.status as Exclude<RecoveryStatus, "dismissed">;
  const { label, Icon, badge } = STATE[status];
  const next = NEXT[r.status];
  const act = nextAction(r, today());
  const age = caseAging(r, today());
  const figs = caseFigures(r);
  const still = r.status !== "recovered" && figs.resolved.gt(0) ? figs.outstanding.toFixed(2) : null;
  const hint = r.status !== "recovered" ? act : null;
  return (
    <motion.li layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="py-2.5 lg:flex lg:flex-wrap lg:items-center lg:gap-x-4">
      {select}
      <button type="button" data-print-keep aria-label={r.title} aria-describedby={`case-${r.id}`} onClick={onOpen} className="-mx-2 flex w-[calc(100%+1rem)] cursor-pointer items-center gap-3 rounded-lg px-2 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-muted lg:w-auto lg:min-w-0 lg:flex-1">
        <span className="relative shrink-0">
          <VendorMark name={r.vendorName} />
          <span aria-hidden className={cn("absolute -right-0.5 -bottom-0.5 grid size-5 place-items-center rounded-full ring-2 ring-card", badge)}><Icon className="size-3" /></span>
        </span>
        <span id={`case-${r.id}`} className="flex min-w-0 flex-1 items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="block break-words text-[0.9375rem] leading-snug font-semibold">{r.vendorName}</span>
            <span className="block break-words text-xs text-muted-foreground">{r.title}</span>
            <span className="block break-words text-xs font-medium">{label}{r.status !== "recovered" && <span className={cn("font-normal", hint?.tone === "bad" ? "text-bad" : "text-muted-foreground")}>, open {age.daysOpen} day{age.daysOpen === 1 ? "" : "s"}{age.milestone === "counter" ? ", counter-offer waiting" : ""}</span>}</span>
            {follow && <span data-testid="follow-up-badge" className={cn("mt-0.5 inline-block rounded-full px-2 py-0.5 text-xs font-semibold", follow.tone === "overdue" ? "bg-bad-bg text-bad" : follow.tone === "today" ? "bg-warn-bg text-warn" : "bg-muted text-muted-foreground")}>{follow.tone === "overdue" ? `Reply overdue ${follow.days} day${follow.days === 1 ? "" : "s"}` : follow.tone === "today" ? "Follow up today" : `Follow up ${fmtDate(follow.date)}`}</span>}
          </span>
          <span className="shrink-0 text-right">
            <span className="num block font-heading text-base leading-snug font-semibold">{formatMoney(r.amount, r.currency)}</span>
            <span className="num block text-xs text-muted-foreground">{still ? `${formatMoney(still, r.currency)} still to come` : "asked for"}</span>
          </span>
        </span>
      </button>
      <div className="flex justify-end empty:hidden lg:w-56 lg:shrink-0 lg:empty:flex">
        {r.status === "flagged" && r.invoiceId && <LinkButton size="sm" href={`/invoices/${r.invoiceId}?dispute=1`} className="mt-1.5 mr-2 min-h-11 lg:mt-0">Write the note</LinkButton>}
        {next && <Button size="sm" variant="secondary" className="mt-1.5 min-h-11 lg:mt-0" title={hint?.label} onClick={() => actions.updateRecovery(r.id, { status: next.to })}>{next.label}<ArrowRight className="size-3.5" aria-hidden /></Button>}
        {!next && OPEN_CASE[r.status] && <Button size="sm" variant="secondary" className="mt-1.5 min-h-11 lg:mt-0" title={hint?.label} onClick={onOpen}>{OPEN_CASE[r.status]}<ArrowRight className="size-3.5" aria-hidden /></Button>}
      </div>
    <div className="mt-2 ml-14 lg:mt-1.5 lg:basis-full"><LoopSteps stage={loopStage(r)} /></div>
    </motion.li>
  );
}

function CaseSheet({ id, onOpen, onClose }: { id: string | null; onOpen: (id: string) => void; onClose: () => void }) {
  const state = useAppState();
  const r = id ? state.recovery.find((x) => x.id === id) : undefined;
  return (
    <Sheet open={!!r} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="w-full gap-0 overflow-hidden p-0 sm:max-w-md">
        {r && <CaseDetail key={r.id} r={r} onNext={onOpen} />}
      </SheetContent>
    </Sheet>
  );
}

function AddForm({ onDone }: { onDone: () => void }) {
  const state = useAppState();
  const [v, setV] = useState({ vendorId: state.vendors[0]?.id ?? "", title: "Charged more than agreed", amount: "", notes: "" }); // the commonest reason; type over it
  const [err, setErr] = useState("");
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const vendor = state.vendors.find((x) => x.id === v.vendorId);
    const amount = amountOrRaw(v.amount);
    if (!vendor || !v.title.trim() || !isValidDecimal(amount) || D(amount).toDecimalPlaces(2).lte(0)) { setErr("Choose a vendor, add a short title and enter a positive amount."); return; }
    actions.addRecovery({ vendorId: vendor.id, vendorName: vendor.name, title: v.title.trim(), amount: D(amount).toFixed(2), currency: state.settings.currency, notes: v.notes });
    onDone();
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label="Vendor" htmlFor="add-vendor"><SelectMenu id="add-vendor" label="Vendor" value={v.vendorId} onChange={(id) => setV({ ...v, vendorId: id })} searchable={state.vendors.length > 8} options={state.vendors.map((x) => ({ value: x.id, label: x.name }))} /></Field>
      <Field label="What happened" htmlFor="add-title"><input id="add-title" maxLength={300} className={fieldClass} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="e.g. Charged after cancellation" /></Field>
      <Field label={`Amount (${state.settings.currency})`} htmlFor="add-amount"><input id="add-amount" inputMode="decimal" className={fieldClass} value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} /></Field>
      <Field label="Notes" htmlFor="add-notes"><Textarea id="add-notes" maxLength={5000} rows={3} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} /></Field>
      {err && <p role="alert" className="text-sm text-bad">{err}</p>}
      <div className="flex justify-end gap-2"><Button onClick={onDone}>Cancel</Button><Button variant="primary" onClick={(e) => (e.currentTarget.form as HTMLFormElement).requestSubmit()}>Add record</Button></div>
    </form>
  );
}
