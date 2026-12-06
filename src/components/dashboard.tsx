"use client";
import { DashboardInsights, RadarBanner } from "@/components/insights/dashboard-insights";
import { setSearch } from "@/lib/search-intent";
import { TrendsPanel } from "@/components/analytics-panels";
import { TriageButton } from "@/components/triage-deck";
import { AuditHealthCard } from "@/components/audit-health";
import { CountUpMoney } from "@/components/count-up";
import { SafeToSpendCard } from "@/components/safe-to-spend";
import { HygieneLink } from "@/components/hygiene-review";
import { DebitWatch } from "@/components/debit-watch";
import { ContractCountdown } from "@/components/contract-countdown";
import Link from "next/link";
import { MESSY_EXAMPLES } from "@/lib/extraction/parsers";
import { pendingWithVendor } from "@/lib/loop";
import { useMemo, useState, useSyncExternalStore } from "react";
import { GET_STARTED_EVENT, getStartedVisible, hideGetStarted } from "@/lib/get-started";
import { AlertCircle, ArrowRight, Check, CheckCircle2, ChevronRight, Circle, Clock3, Database, Download, HeartPulse, Inbox, Landmark, ListChecks, Store, Upload, X } from "lucide-react";
import { D, formatMoney } from "@/lib/audit/money";
import { useVendorStats } from "@/lib/data/hooks";
import { actionQueue, dashboardMetrics, nextActions, pastDueCount, pendingCreditNote, stakeByVendor, type NextAction } from "@/lib/data/selectors";
import { useBackupAge } from "@/lib/backup";
import { ChartCard } from "@/components/charts/kpi-charts";
import { SpendBars } from "@/components/spend-bars";
import { VendorMark } from "@/components/vendor-mark";
import { SnoozedList } from "@/components/snooze";
import { Greeting } from "@/components/greeting";
import { ChartEmpty } from "@/components/charts";
import { creditBalanceByCurrency, creditsToResolve, formatBalances } from "@/lib/credits";
import { isSimulated } from "@/lib/evidence";
import { Card, Disclosure, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { cn } from "@/lib/cn";


function GetStarted({ steps }: { steps: { label: string; done: boolean; href: string }[] }) {
  const visible = useSyncExternalStore(
    (cb) => { window.addEventListener(GET_STARTED_EVENT, cb); return () => window.removeEventListener(GET_STARTED_EVENT, cb); },
    getStartedVisible,
    () => false,
  );
  const done = steps.filter((s) => s.done).length;
  if (!visible || done === steps.length) return null;
  return (
    <section aria-label="Get started" className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-xl bg-card px-4 py-3">
      <p className="text-sm font-semibold">Get started <span className="num font-normal text-muted-foreground">{done} of {steps.length}</span></p>
      <ul className="order-last flex w-full flex-col sm:order-none sm:w-auto sm:flex-1 sm:flex-row sm:flex-wrap sm:gap-x-5">
        {steps.map((s) => (
          <li key={s.label}><Link href={s.href} className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground sm:min-h-9">
            {s.done ? <Check className="size-4 text-ok" aria-hidden /> : <Circle className="size-4" aria-hidden />}<span className={s.done ? "line-through" : ""}>{s.label}</span>
          </Link></li>
        ))}
      </ul>
      <button type="button" aria-label="Hide get started" onClick={hideGetStarted} className="ml-auto grid size-11 sm:size-9 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted"><X className="size-4" aria-hidden /></button>
    </section>
  );
}

export const URGENCY = {
  overdue: { label: "Overdue", cls: "bg-bad-bg text-bad ring-bad-line" },
  soon: { label: "Due soon", cls: "bg-warn-bg text-warn ring-warn-line" },
  later: { label: "Not due yet", cls: "bg-muted text-muted-foreground ring-line" },
  paid: { label: "Already paid", cls: "bg-muted text-muted-foreground ring-line" },
} as const;

const SAMPLE_MONTHS = [["Jun", 1180, 0], ["Jul", 1215, 0], ["Aug", 1190, 163], ["Sep", 1260, 0], ["Oct", 1240, 40], ["Nov", 1295, 0]].map(([label, total, flagged]) => ({ label: label as string, total: total as number, flagged: flagged as number }));

/** First-launch trend: an empty canvas with a one-click preview of what the spending trend will look like. */
function EmptyTrend({ format }: { format: (n: number) => string }) {
  const [on, setOn] = useState(false);
  return (
    <section aria-label="Spending trend preview" className="mt-4">
      {on ? <><div className="mb-2 flex items-center justify-between gap-3"><p className="rounded-full bg-muted px-3 py-1 text-xs font-medium">Sample history, not your data</p><button type="button" onClick={() => setOn(false)} className="min-h-9 cursor-pointer text-sm font-medium text-primary hover:underline">Hide sample</button></div><SpendBars months={SAMPLE_MONTHS} format={format} /></>
        : <ChartEmpty title="Your spending trend will appear here" onPreview={() => setOn(true)}>Each invoice adds a point, and unusual months stand out.</ChartEmpty>}
    </section>
  );
}

export function whenText(a: NextAction) {
  if (a.days === null) return "No due date";
  if (a.kind === "followup") return a.dated ? (a.days! < 0 ? `Date in ${-a.days!} day${a.days === -1 ? "" : "s"}` : a.days === 0 ? "Date is today" : `Follow-up ${a.days} day${a.days === 1 ? "" : "s"} overdue`) : `Quiet for ${a.days} days`;
  if (a.urgency === "paid") return "Paid";
  return a.days < 0 ? `${-a.days} day${a.days === -1 ? "" : "s"} overdue` : a.days === 0 ? "Due today" : `Due in ${a.days} day${a.days === 1 ? "" : "s"}`;
}

const statusText = (a: NextAction) => {
  if (a.days === null || a.urgency === "paid") return URGENCY[a.urgency].label;
  const when = whenText(a);
  return when;
};

/** One status line: an icon and words, so urgency never depends on colour. */
function When({ a }: { a: NextAction }) {
  const Icon = a.urgency === "overdue" ? AlertCircle : Clock3;
  return (
    <span className={cn("flex items-center gap-1 text-xs", a.urgency === "overdue" ? "font-medium text-bad" : a.urgency === "soon" ? "font-medium text-warn" : "text-muted-foreground")}>
      <Icon className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{statusText(a)}</span>
    </span>
  );
}

const WIDE = "(min-width: 1024px)";
const watchWide = (cb: () => void) => { const q = window.matchMedia(WIDE); q.addEventListener("change", cb); return () => q.removeEventListener("change", cb); };

const useWide = () => useSyncExternalStore(watchWide, () => window.matchMedia(WIDE).matches, () => false);

/** On a laptop each detail panel is its own dropdown. On a phone they are plain panels, because the whole outlook is already folded. */
function Detail({ wide, title, subtitle, children }: { wide: boolean; title: string; subtitle: string; children: React.ReactNode }) {
  return wide ? <Disclosure title={title} subtitle={subtitle}>{children}</Disclosure> : <ChartCard title={title} subtitle={subtitle}>{children}</ChartCard>;
}

/**
 * Each invoice appears once (findings rolled up). Amounts are possible, not confirmed, and shown per currency.
 * Row anatomy adapted from 21st.dev "Transaction List" (hari): round mark, name and detail, amount on the right.
 */
function NextActions({ actions, compact = false }: { actions: NextAction[]; /** Phone: only the next one, with a quieter button, so the hero keeps the single main action. */ compact?: boolean }) {
  const shown = actions.slice(0, compact ? 1 : 4);
  return (
    <section aria-labelledby="attn-h" data-testid="next-actions" className="flex min-w-0 flex-col">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 id="attn-h" className="text-lg font-semibold">What to do next</h2>
        {actions.length > 0 && <Link href="/todo" className="inline-flex min-h-11 items-center px-1 text-sm font-medium text-primary">See all {actions.length}</Link>}
      </div>
      <SnoozedList compact />
      {shown.length === 0 ? (
        <p className="flex gap-3 rounded-xl bg-card p-4 text-sm"><CheckCircle2 className="size-5 shrink-0 text-ok" aria-hidden />Nothing flagged and no follow-ups waiting. Our checks are not a guarantee, so keep reading bills before you pay.</p>
      ) : (
        <ol className="flex-1 divide-y divide-line rounded-xl bg-card px-4">
          {shown.map((a, i) => {
            const amount = a.amount ? formatMoney(a.amount.value, a.amount.currency) : null;
            const lead = i === 0;
            return (
              <li key={a.id} className="py-1">
                <Link href={a.href} className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors active:bg-muted sm:hover:bg-muted/60">
                  <VendorMark name={a.vendorName} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.9375rem] font-semibold">{a.vendorName}</span>
                    <When a={a} />
                    {!lead && <span className={cn("text-xs text-muted-foreground", compact ? "line-clamp-1" : "line-clamp-2")}>{a.reason}</span>}
                  </span>
                  <span className="num shrink-0 text-right font-heading text-base font-semibold">{amount}</span>
                  {!lead && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                </Link>
                {lead && (
                  <div className="pb-3">
                    <p className="text-sm">{a.reason}</p>
                    {amount && <p className="mt-0.5 text-xs text-muted-foreground">{a.kind === "followup" ? "Amount in dispute, not yet received" : "Possible overcharge, not confirmed"}</p>}
                    <LinkButton href={a.href} variant={compact ? "secondary" : "primary"} className="mt-3 w-full">{a.cta}<ArrowRight className="size-4" aria-hidden /></LinkButton>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

const SHORTCUTS = [
  { href: "/todo", label: "To-do", icon: ListChecks },
  { href: "/vendors", label: "Vendors", icon: Store },
  { href: "/payments", label: "Bank check", icon: Landmark },
  { href: "/data", label: "Your data", icon: Database },
];

function Shortcuts() {
  return (
    <nav aria-label="Shortcuts">
      <ul className="grid grid-cols-4 gap-2">
        {SHORTCUTS.map(({ href, label, icon: Icon }) => (
          <li key={href}>
            <Link href={href} className="group flex min-h-16 flex-col sm:min-h-20 items-center gap-1.5 rounded-lg text-center text-xs font-medium">
              <span className="grid size-12 place-items-center rounded-full sm:size-14 bg-card transition-transform group-active:scale-95 group-hover:bg-accent"><Icon className="size-5" aria-hidden /></span>
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const SHADE = ["bg-hero-foreground", "bg-hero-foreground/55", "bg-hero-foreground/30", "bg-hero-foreground/15"];

/** Who the possible overcharge sits with: one split bar and a short key. */
function StakeSplit({ parts }: { parts: { name: string; pct: number }[] }) {
  return (
    <div className="mt-3 sm:mt-5">
      <div aria-hidden className="flex h-2 sm:h-2.5 gap-0.5 overflow-hidden rounded-full">
        {parts.map((p, i) => <span key={p.name} className={SHADE[i]} style={{ width: `${p.pct}%` }} />)}
      </div>
      <ul aria-label="Share by vendor" className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs sm:grid sm:grid-cols-2">
        {parts.map((p, i) => <li key={p.name} className="flex min-w-0 items-center gap-1.5"><span aria-hidden className={cn("size-2.5 shrink-0 rounded-sm", SHADE[i])} /><span className="truncate">{p.name}</span><span className="num font-semibold sm:ml-auto">{Math.round(p.pct)}%</span></li>)}
      </ul>
    </div>
  );
}

export function Dashboard() {
  const { state, audits, stats } = useVendorStats();
  const m = useMemo(() => dashboardMetrics(state, audits, 6), [state, audits]);
  const cur = m.currency;
  const backupDays = useBackupAge();
  const wide = useWide();
  const medicalUnpaid = state.invoices.filter((i) => i.medical && !i.isCredit && i.paymentStatus !== "paid");
  const hasOwnData = state.invoices.some((i) => i.source !== "demo" && !isSimulated(i)); // scripted examples need no backup
  const whole = (v: number) => formatMoney(v.toFixed(2), cur);
  const exactSpend = (v: number) => formatMoney(v.toFixed(2), m.spendCurrency); // same cents as the invoice it came from

  const creditsToDo = useMemo(() => creditsToResolve(state), [state]);
  const queue = useMemo(() => actionQueue(state, audits), [state, audits]);
  const actions = useMemo(() => nextActions(state, audits), [state, audits]);
  const vendors = useMemo(() => stakeByVendor(queue, cur), [queue, cur]);
  const vendorTotal = vendors.reduce((a, v) => a.plus(v.amount), D(0));

  const limit = (s: (typeof stats)[number]) => (s.vendor.billing === "variable" ? 15 : 5);
  const moved = stats.filter((s) => s.changePct !== null && s.changePct >= 5 && s.vendor.monitoring.enabled).sort((a, b) => b.changePct! - a.changePct!);

  const creditBanner = creditsToDo.length > 0 && (
    <section aria-label="Credit notes to resolve" className="bg-card px-4 py-3 text-sm">
      <p><strong>{creditsToDo.length} credit note{creditsToDo.length === 1 ? "" : "s"} to resolve.</strong> <span className="text-muted-foreground">{formatBalances(creditBalanceByCurrency(creditsToDo))} not yet confirmed applied or refunded. Not counted in spending.</span></p>
      <Link href="/invoices?status=credits" className="inline-flex min-h-11 items-center font-medium text-primary">Review credit notes</Link>
    </section>
  );

  if (!state.invoices.some((i) => !i.isCredit)) {
    return (
      <>
        <PageHeader title="Home" />
        {creditBanner && <div className="mb-4 overflow-hidden rounded-xl">{creditBanner}</div>}
        <Card><EmptyState icon={Inbox} title="Your invoice history starts here" action={<div className="flex flex-wrap justify-center gap-2"><LinkButton href="/invoices/new" variant="primary"><Upload className="size-4" />Upload your first invoice</LinkButton><LinkButton href="/demo">Try sample data</LinkButton></div>}>
          Upload your first bill to establish a baseline and catch unexpected charges.
        </EmptyState></Card>
        <EmptyTrend format={whole} />
        <section aria-label="Try a messy example" className="mt-4">
          <h2 className="mb-2 text-sm font-semibold">Or see it work on something messy</h2>
          <ul className="grid gap-2 sm:grid-cols-3">
            {MESSY_EXAMPLES.map((x, i) => <li key={x.label}><Link href={`/invoices/new?example=${i}`} className="flex min-h-14 flex-col justify-center rounded-xl bg-card px-4 py-3 text-sm font-medium ring-1 ring-border transition-transform active:scale-[0.98] hover:bg-muted">{x.label}<span className="mt-0.5 text-xs font-normal text-muted-foreground">{x.hint}</span></Link></li>)}
          </ul>
        </section>
      </>
    );
  }

  const rs = m.recoveryStats;
  const otherCurrencyCases = state.recovery.filter((r) => r.currency !== cur && r.status !== "dismissed").length;
  const top = m.atStake[0];
  const headline = top ? formatMoney(top.amount, top.currency) : formatMoney(0, cur);
  const flagged = m.needsReview.length > 0;
  // The split is drawn only when it adds up to the headline figure, so the two can never disagree.
  const splitAgrees = !!top && top.currency === cur && vendors.length > 1 && vendorTotal.minus(top.amount).abs().lt("0.01");
  const parts = splitAgrees
    ? [...vendors.slice(0, 3).map((v) => ({ name: v.vendorName, amount: v.amount })), ...(vendors.length > 3 ? [{ name: `${vendors.length - 3} more`, amount: vendors.slice(3).reduce((a, v) => a.plus(v.amount), D(0)) }] : [])]
      .map((p) => ({ name: p.name, pct: p.amount.div(vendorTotal).times(100).toNumber() }))
    : [];
  const recoveredNote = pendingCreditNote(rs, (d) => formatMoney(d, cur)) ?? (otherCurrencyCases ? `Only ${cur}. ${otherCurrencyCases} case${otherCurrencyCases === 1 ? "" : "s"} in other currencies are on the Disputes page.` : "Only what you marked as received");
  const pastDue = pastDueCount(state);
  const held = pendingWithVendor(state.recovery, state.invoices, cur);

  const figures = (
        <div className="grid min-w-0 grid-cols-1 content-start gap-4 lg:gap-6">
          <section aria-label="Key figures" className="grid min-w-0 grid-cols-1 gap-3">
            <div className={cn("rounded-3xl p-4 text-hero-foreground sm:rounded-[1.75rem] sm:p-7", flagged || top ? "bg-hero" : "bg-hero-clear")}>
              <p className="flex items-center justify-between gap-3 text-sm font-medium">You may be overpaying<span className="rounded-full bg-hero-foreground/10 px-2.5 py-1 text-xs">{top?.currency ?? cur}</span></p>
              <Link href="/invoices?status=attention" className={cn("num mt-2 block min-h-11 w-fit content-center sm:mt-3 max-w-full font-heading leading-none font-semibold tracking-tight break-words", headline.length > 11 ? "text-3xl sm:text-5xl" : "text-[2.5rem] sm:text-6xl")}>
                <CountUpMoney value={top ? top.amount.toString() : "0"} currency={top?.currency ?? cur} />
              </Link>
              <p className="mt-2 text-sm" data-testid="plain-summary">
                {flagged ? <>{m.needsReview.length} invoice{m.needsReview.length === 1 ? " needs" : "s need"} a look. Not confirmed yet.</> : "Nothing flagged by our checks. That is not a guarantee."}
                {m.atStake.length > 1 && <> Also {m.atStake.slice(1).map((t) => formatMoney(t.amount, t.currency)).join(", ")}, kept separate by currency.</>}
              </p>
              {wide && parts.length > 1 && <StakeSplit parts={parts} />}
              <div className="mt-3 grid grid-cols-2 gap-2 sm:mt-5">
                <TriageButton className="flex h-auto min-h-11 items-center justify-center rounded-full border-0 bg-hero-foreground px-3 text-sm font-semibold text-white transition-transform hover:bg-hero-foreground active:scale-[0.98] sm:min-h-12" fallback={<Link href={flagged ? "/invoices?status=attention" : "/invoices/new"} className="flex h-auto min-h-11 items-center justify-center rounded-full border-0 bg-hero-foreground px-3 text-sm font-semibold text-white transition-transform hover:bg-hero-foreground active:scale-[0.98] sm:min-h-12">{flagged ? "Review bills" : "Check a bill"}</Link>} />
                <Link href="/pay-run" className="flex min-h-11 items-center justify-center rounded-full bg-white/75 px-3 text-sm font-semibold transition-transform hover:bg-white active:scale-[0.98] sm:min-h-12">Bills to pay</Link>
              </div>
            </div>
            <div className="grid grid-cols-[1.4fr_1fr] divide-x divide-line rounded-xl bg-card">
              <Link href="/disputes" className="block rounded-l-xl px-4 py-2.5 active:bg-muted sm:py-3 sm:hover:bg-muted/60">
                <span className="block text-xs text-muted-foreground">Received or credited</span>
                <span className="num mt-0.5 block font-heading text-xl font-semibold text-ok sm:mt-1 sm:text-2xl"><CountUpMoney value={m.recovered.toFixed(2)} currency={cur} /></span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{recoveredNote}</span>
                {held.gt(0) && <span className="num mt-1 block text-xs font-semibold">{formatMoney(held.toFixed(2), cur)} of your money pending recovery</span>}
              </Link>
              <Link href="/invoices" className="block rounded-r-xl px-4 py-2.5 active:bg-muted sm:py-3 sm:hover:bg-muted/60">
                <span className="block text-xs text-muted-foreground">Past due</span>
                <span className={cn("num mt-0.5 block font-heading text-xl font-semibold sm:mt-1 sm:text-2xl", pastDue > 0 && "text-bad")}>{pastDue}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{pastDue === 1 ? "unpaid bill" : "unpaid bills"}</span>
              </Link>
            </div>
          </section>

          {wide && <Shortcuts />}
        </div>
  );
  const spending = (
          <div className="flex flex-col lg:flex-1 lg:[&>section]:flex lg:[&>section]:flex-1 lg:[&>section]:flex-col">
            <SpendBars months={m.monthly} format={exactSpend} currency={m.spendCurrency} />
            {m.otherCurrencySpendInvoices > 0 && <p className="mt-2 text-xs text-muted-foreground">Chart shows {m.spendCurrency} only. {m.otherCurrencySpendInvoices} invoice{m.otherCurrencySpendInvoices === 1 ? "" : "s"} in other currencies {m.otherCurrencySpendInvoices === 1 ? "is" : "are"} not included and never added in.</p>}
          </div>
  );
  const reminders = (
        <div className="grid min-w-0 grid-cols-1 gap-4 [&:not(:has(>:not(:empty)))]:hidden">
          {/* Reminders: one list, hidden when there is nothing to remind about. */}
          <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl bg-border empty:hidden">
            <ContractCountdown />
            {hasOwnData && backupDays !== undefined && (backupDays === null || backupDays >= 30) && (
              <Link href="/data" className="flex items-center gap-3 bg-card px-4 py-3 text-sm active:bg-muted">
                <Download className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">Your invoices live only in this browser. <strong className="font-semibold">{backupDays === null ? "Download a backup" : `Last backup ${backupDays} days ago. Download a new one`}</strong> so clearing site data can’t erase them.</span>
              </Link>
            )}
            {creditBanner}
            {medicalUnpaid.length > 0 && (
              <Link href="/invoices" onClick={() => setSearch("invoices", "medical")} className="flex items-start gap-3 bg-card px-4 py-3 text-sm active:bg-muted">
                <HeartPulse className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0"><strong className="font-semibold">{medicalUnpaid.length} unpaid medical bill{medicalUnpaid.length === 1 ? "" : "s"}.</strong> Check {medicalUnpaid.length === 1 ? "it" : "each one"} against your insurer’s statement before paying.</span>
              </Link>
            )}
          </div>

          <GetStarted steps={[
            { label: "Check one of your own invoices", done: state.invoices.some((i) => i.source === "upload" && !i.isCredit && !isSimulated(i)), href: "/invoices/new" },
            { label: "Review a finding", done: Object.keys(state.decisions).length > 0, href: "/invoices?status=attention" },
            { label: "Draft a dispute note", done: state.recovery.some((r) => r.notes?.includes("Note drafted in Overbill")), href: "/invoices?status=attention" },
          ]} />
        </div>
  );
  const details = (
        <>
        <Detail wide={wide} title="Vendor price changes" subtitle="Latest vs usual charge">
          {moved.length === 0 ? <p className="text-sm text-muted-foreground">No monitored vendor has moved beyond its normal range.</p> : (
            <>
              <div className="overflow-x-auto"><table className="num w-full text-sm">
                <caption className="sr-only">Latest and usual charge per vendor</caption>
                <thead><tr className="eyebrow text-left"><th scope="col" className="pb-1 font-semibold">Vendor</th><th scope="col" className="pb-1 pl-3 text-right font-semibold">Latest</th><th scope="col" className="pb-1 pl-3 text-right font-semibold">Usual</th><th scope="col" className="pb-1 pl-3 text-right font-semibold">Change</th><th scope="col" className="hidden pb-1 pl-3 text-right font-semibold sm:table-cell">Alert at</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {moved.map((s) => (
                    <tr key={s.vendor.id}>
                      <th scope="row" className="py-1.5 text-left font-medium"><Link href={`/vendors/${s.vendor.id}`} className="hover:underline">{s.vendor.name}</Link></th>
                      <td className="py-1.5 pl-2 text-right">{formatMoney(s.latest!.total, s.latest!.currency)}</td>
                      <td className="py-1.5 pl-2 text-right text-muted-foreground">{s.average ? formatMoney(s.average, s.latest!.currency) : "—"}</td>
                      <td className={`pl-3 py-1.5 text-right font-semibold ${s.changePct! >= limit(s) ? "text-warn" : "text-muted-foreground"}`}>+{s.changePct}%{s.changePct! >= limit(s) ? <span className="sr-only"> (over threshold)</span> : null}</td>
                      <td className="hidden pl-3 py-1.5 text-right text-muted-foreground sm:table-cell">{limit(s)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </>
          )}
        </Detail>

        <Detail wide={wide} title="Where the money at stake sits" subtitle="Open findings by vendor">
          {vendors.length === 0 ? <p className="text-sm text-muted-foreground">No open anomalies with money at stake.</p> : (
            <ol className="-mx-2 grid">
              {vendors.slice(0, 4).map((v, n) => {
                const pct = vendorTotal.gt(0) ? v.amount.div(vendorTotal).times(100).toNumber() : 0;
                return (
                  <li key={v.vendorId}>
                    <Link href="/invoices?status=attention" onClick={() => setSearch("invoices", v.vendorName)} className="grid grid-cols-[1.25rem_1fr_auto] items-center gap-x-3 gap-y-1 rounded-md px-2 py-2 transition-colors duration-150 hover:bg-canvas">
                      <span className="num text-sm font-semibold text-subtle">{n + 1}</span>
                      <span className="min-w-0"><span className="block truncate text-sm font-medium">{v.vendorName}</span><span className="block text-xs text-muted-foreground">{v.findings} open anomal{v.findings === 1 ? "y" : "ies"}</span></span>
                      <span className="num text-right text-sm font-semibold">{formatMoney(v.amount, cur)}<span className="ml-1.5 text-xs font-normal text-muted-foreground">{Math.round(pct)}%</span></span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          )}
        </Detail>
        </>
  );

  // Laptop: paired rows, so both columns start and end on the same lines. Anything without a partner spans the full width.
  if (wide) return (
    <div className="grid w-full min-w-0 grid-cols-1 gap-6">
      <h1 className="sr-only">Home</h1>
      <Greeting className="text-3xl" />
      <div className="grid min-w-0 grid-cols-2 gap-x-8">
        {figures}
        <div className="flex min-w-0 flex-col gap-4">
          {spending}
          <DebitWatch />
        </div>
      </div>
      <div className="grid min-w-0 auto-cols-fr grid-flow-col items-start gap-3 max-xl:[&_button[aria-expanded]]:min-h-20">
        <TrendsPanel part="panels" />
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-x-8">
        <NextActions actions={actions} />
        <section aria-labelledby="outlook-h" className="flex min-w-0 flex-col">
          <div className="mb-2 flex min-h-11 items-center"><h2 id="outlook-h" className="text-lg font-semibold">Spending outlook</h2></div>
          <TrendsPanel part="forecast" />
        </section>
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-x-8"><SafeToSpendCard /><HygieneLink /></div>
      <RadarBanner />
      {reminders}
      <AuditHealthCard />
      <div className="grid min-w-0 grid-cols-3 items-start gap-3"><DashboardInsights /></div>
      <div className="grid min-w-0 auto-cols-fr grid-flow-col items-start gap-3 max-xl:[&_button[aria-expanded]]:min-h-20">
        {details}
      </div>
    </div>
  );

  // Phone: the amount, money received, the next bill. Everything else waits under "More"; reminders stay out because they can matter today.
  return (
    <div className="grid w-full min-w-0 grid-cols-1 gap-4">
      <h1 className="sr-only">Home</h1>
      {figures}
      <NextActions actions={actions} compact />
      <SafeToSpendCard />
      {reminders}
      <Disclosure title="More" subtitle="Shortcuts, audit health, spending and forecasts">
        <div className="grid min-w-0 grid-cols-1 gap-3">
          <HygieneLink />
          <Shortcuts />
          <AuditHealthCard />
          {spending}
          <RadarBanner />
          <DashboardInsights />
          <Disclosure title="Direct-debit watch" subtitle="Check a bank CSV for debits that went up">
            <DebitWatch bare />
          </Disclosure>
          <Disclosure title="Spending outlook" subtitle="Forecast, recovery and price changes">
            <TrendsPanel />
            <div className="grid grid-cols-1 gap-3">{details}</div>
          </Disclosure>
        </div>
      </Disclosure>
    </div>
  );
}
