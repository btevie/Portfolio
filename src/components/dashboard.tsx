"use client";
import { RadarBanner } from "@/components/insights/dashboard-insights";
import { setSearch } from "@/lib/search-intent";
import { TriageButton } from "@/components/triage-deck";
import { CountUpMoney } from "@/components/count-up";
import { ContractCountdown } from "@/components/contract-countdown";
import Link from "next/link";
import { MESSY_EXAMPLES } from "@/lib/extraction/parsers";
import { pendingWithVendor } from "@/lib/loop";
import { FeeContrast } from "@/components/fee-contrast";
import { useMemo, useState, useSyncExternalStore } from "react";
import { AlertCircle, ArrowRight, CheckCircle2, ChevronRight, Clock3, HeartPulse } from "lucide-react";
import { CuteBank, CuteJar, CuteShop, CuteTodo } from "@/components/ui/cute-icons";
import { D, formatMoney } from "@/lib/audit/money";
import { useVendorStats } from "@/lib/data/hooks";
import { actionQueue, dashboardMetrics, nextActions, pastDueCount, pendingCreditNote, stakeByVendor, type NextAction } from "@/lib/data/selectors";
import { SpendBars } from "@/components/spend-bars";
import { VendorMark } from "@/components/vendor-mark";
import { SnoozedList } from "@/components/snooze";
import { Greeting } from "@/components/greeting";
import { ChartEmpty } from "@/components/charts";
import { creditBalanceByCurrency, creditsToResolve, formatBalances } from "@/lib/credits";
import { GetStarted } from "@/components/get-started";
import { PiggyBank } from "@/components/piggy-bank";
import { Owl } from "@/components/ui/owl";
import { SampleAuditCard } from "@/components/sample-audit-cta";
import { LinkButton, PageHeader } from "@/components/ui";
import { ContinueFromData } from "@/components/continue-on";
import { cn } from "@/lib/cn";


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
    <section aria-label="Spending trend preview" className="mt-2">
      {on ? <><div className="mb-2 flex items-center justify-between gap-3"><p className="rounded-full bg-muted px-3 py-1 text-xs font-medium">Sample history, not your data</p><button type="button" onClick={() => setOn(false)} className="min-h-9 cursor-pointer text-sm font-medium text-primary hover:underline">Hide sample</button></div><SpendBars months={SAMPLE_MONTHS} format={format} /></>
        : <ChartEmpty compact title="Your spending trend will appear here" onPreview={() => setOn(true)}>Each invoice adds a point, and unusual months stand out.</ChartEmpty>}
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
        <div className="space-y-3"><p className="flex gap-3 rounded-xl bg-card p-4 text-sm"><CheckCircle2 className="size-5 shrink-0 text-ok" aria-hidden />Nothing flagged and no follow-ups waiting. Our checks are not a guarantee, so keep reading bills before you pay.</p><ContinueFromData ctx={{ skip: ["/todo"] }} className="max-w-none" /></div>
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
                    {amount && <p className="mt-0.5 hidden text-xs text-muted-foreground sm:block">{a.kind === "followup" ? "Amount in dispute, not yet received" : "Possible overcharge, not confirmed"}</p>}
                    <LinkButton href={a.href} variant="secondary" className="mt-3 w-full">{a.cta}<ArrowRight className="size-4" aria-hidden /></LinkButton>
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
  { href: "/todo", label: "To-do", icon: CuteTodo },
  { href: "/vendors", label: "Vendors", icon: CuteShop },
  { href: "/payments", label: "Bank check", icon: CuteBank },
  { href: "/data", label: "Your data", icon: CuteJar },
];

function Shortcuts() {
  return (
    <nav aria-label="Shortcuts" className="rounded-2xl bg-card px-2 py-4">
      <ul className="grid grid-cols-4 gap-1">
        {SHORTCUTS.map(({ href, label, icon: Icon }) => (
          <li key={href}>
            <Link href={href} className="group flex min-h-16 flex-col sm:min-h-20 items-center gap-1.5 rounded-lg text-center text-xs font-medium">
              <span className="grid size-12 place-items-center rounded-full bg-muted sm:size-14 transition-transform group-active:scale-95 group-hover:bg-accent"><Icon className="size-6" aria-hidden /></span>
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
  const { state, audits } = useVendorStats();
  const m = useMemo(() => dashboardMetrics(state, audits, 6), [state, audits]);
  const cur = m.currency;
  const wide = useWide();
  const medicalUnpaid = state.invoices.filter((i) => i.medical && !i.isCredit && i.paymentStatus !== "paid");
  const whole = (v: number) => formatMoney(v.toFixed(2), cur);
  const exactSpend = (v: number) => formatMoney(v.toFixed(2), m.spendCurrency); // same cents as the invoice it came from

  const creditsToDo = useMemo(() => creditsToResolve(state), [state]);
  const queue = useMemo(() => actionQueue(state, audits), [state, audits]);
  const actions = useMemo(() => nextActions(state, audits), [state, audits]);
  const vendors = useMemo(() => stakeByVendor(queue, cur), [queue, cur]);
  const vendorTotal = vendors.reduce((a, v) => a.plus(v.amount), D(0));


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
        <SampleAuditCard />
        <p className="mt-4 text-center text-sm text-muted-foreground"><strong className="font-semibold text-foreground">Your invoice history starts here.</strong> Your first bill sets the baseline for catching unexpected charges.</p>
        <details className="mt-3 rounded-xl border border-[var(--card-edge)] bg-card" data-testid="empty-more">
          <summary className="flex min-h-9 cursor-pointer items-center px-3 text-[11px] font-semibold">More ways to try it<span className="ml-2 font-normal text-muted-foreground max-sm:sr-only">messy examples, trend preview</span></summary>
          <div className="px-3 pb-3">
            <ul aria-label="Try a messy example" className="grid gap-1.5 sm:grid-cols-3">
              {MESSY_EXAMPLES.map((x, i) => <li key={x.label}><Link href={`/invoices/new?example=${i}`} className="flex min-h-11 flex-col justify-center rounded-lg bg-muted/50 px-3 py-1 text-[11px] font-medium ring-1 ring-border transition-transform active:scale-[0.98] hover:bg-muted">{x.label}<span className="text-[10px] font-normal leading-tight text-muted-foreground">{x.hint}</span></Link></li>)}
            </ul>
            <EmptyTrend format={whole} />
          </div>
        </details>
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
              <p className="flex items-center justify-between gap-3 text-sm font-medium"><span className="inline-flex items-center gap-2"><Owl size={32} mood={flagged || top ? "alert" : "win"} sparkles={!(flagged || top)} />{flagged || top ? "Possible overcharges to review" : "Bills checked for overcharges"}</span><span className="rounded-full bg-hero-foreground/10 px-2.5 py-1 text-xs">{top?.currency ?? cur}</span></p>
              <Link href="/invoices?status=attention" className={cn("num mt-2 block min-h-11 w-fit content-center sm:mt-3 max-w-full font-heading leading-none font-semibold tracking-tight break-words", headline.length > 11 ? "text-3xl sm:text-5xl" : "text-[2.25rem] sm:text-6xl")}>
                <CountUpMoney value={top ? top.amount.toString() : "0"} currency={top?.currency ?? cur} />
              </Link>
              <p className="mt-1.5 text-sm max-sm:line-clamp-2 sm:mt-2" data-testid="plain-summary">
                {flagged ? <>{m.needsReview.length} bill{m.needsReview.length === 1 ? " needs" : "s need"} a closer look. Possible overcharges are not confirmed.</> : "No overcharges flagged. That is not a guarantee, so keep reviewing each bill."}
                {m.atStake.length > 1 && <span className="max-sm:hidden"> Also {m.atStake.slice(1).map((t) => formatMoney(t.amount, t.currency)).join(", ")}, kept separate by currency.</span>}
              </p>
              {wide && parts.length > 1 && <StakeSplit parts={parts} />}
              <div className="mt-2.5 grid grid-cols-2 gap-2 sm:mt-5">
                <TriageButton label="Review findings" className="flex h-auto min-h-11 items-center justify-center rounded-full border-0 bg-hero-foreground px-3 text-sm font-semibold text-white transition-transform hover:bg-hero-foreground active:scale-[0.98] sm:min-h-12" fallback={<Link href={flagged ? "/invoices?status=attention" : "/invoices/new"} className="flex h-auto min-h-11 items-center justify-center rounded-full border-0 bg-hero-foreground px-3 text-sm font-semibold text-white transition-transform hover:bg-hero-foreground active:scale-[0.98] sm:min-h-12">{flagged ? "Review flagged bills" : "Audit a bill"}</Link>} />
                <Link href="/pay-run" className="flex min-h-11 items-center justify-center rounded-full px-3 text-sm font-medium text-hero-foreground/75 underline-offset-4 hover:text-hero-foreground hover:underline sm:min-h-12">Bills to pay</Link>
              </div>
              <p className="mt-2 text-xs text-hero-foreground/75">Findings point to bill evidence and exact-cent differences. Nothing is disputed or sent automatically.</p>
            </div>
            <div className="grid grid-cols-[1.4fr_1fr] divide-x divide-line rounded-xl bg-card">
              <Link href="/disputes" className="block rounded-l-xl px-4 py-2.5 active:bg-muted sm:py-3 sm:hover:bg-muted/60">
                <span className="block text-xs text-muted-foreground">Received or credited</span>
                <span className="num mt-0.5 block font-heading text-xl font-semibold text-ok sm:mt-1 sm:text-2xl"><CountUpMoney value={m.recovered.toFixed(2)} currency={cur} /></span>
                <span className="mt-0.5 block text-xs text-muted-foreground max-sm:hidden">{recoveredNote}</span>
                {m.recovered.gt(0) && <FeeContrast amount={m.recovered.toFixed(2)} currency={cur} className="mt-1.5 max-sm:hidden" />}
                {held.gt(0) && <span className="num mt-1 block text-xs font-semibold">{formatMoney(held.toFixed(2), cur)} of your money pending recovery</span>}
              </Link>
              <Link href="/invoices" className="block rounded-r-xl px-4 py-2.5 active:bg-muted sm:py-3 sm:hover:bg-muted/60">
                <span className="block text-xs text-muted-foreground">Past due</span>
                <span className={cn("num mt-0.5 block font-heading text-xl font-semibold sm:mt-1 sm:text-2xl", pastDue > 0 && "text-bad")}>{pastDue}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground max-sm:hidden">{pastDue === 1 ? "unpaid bill" : "unpaid bills"}</span>
              </Link>
            </div>
          </section>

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
            {creditBanner}
            {medicalUnpaid.length > 0 && (
              <Link href="/invoices" onClick={() => setSearch("invoices", "medical")} className="flex items-start gap-3 bg-card px-4 py-3 text-sm active:bg-muted">
                <HeartPulse className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0"><strong className="font-semibold">{medicalUnpaid.length} unpaid medical bill{medicalUnpaid.length === 1 ? "" : "s"}.</strong> Check {medicalUnpaid.length === 1 ? "it" : "each one"} against your insurer’s statement before paying.</span>
              </Link>
            )}
          </div>

        </div>
  );

  // Laptop: paired rows, so both columns start and end on the same lines. Anything without a partner spans the full width.
  if (wide) return (
    <div className="grid w-full min-w-0 grid-cols-1 gap-6">
      <h1 className="sr-only">Home</h1>
      <Greeting className="text-3xl" />
      <div className="grid min-w-0 grid-cols-2 gap-x-8">
        {figures}
        <div className="flex min-w-0 flex-col gap-4">{spending}</div>
      </div>
      <NextActions actions={actions} />
      <GetStarted />
      <PiggyBank />
      <RadarBanner />
      {reminders}
      <p className="text-sm text-muted-foreground">Trends and the spending outlook are under <Link href="/money?tab=outlook" className="font-medium text-primary hover:underline">Money</Link>. Audit health and insights are on <Link href="/invoices" className="font-medium text-primary hover:underline">Bills</Link>.</p>
    </div>
  );

  // Phone: the amount, money received, the next bill. Shortcuts and spending follow; reminders stay out because they can matter today.
  return (
    <div className="grid w-full min-w-0 grid-cols-1 gap-7">
      <h1 className="sr-only">Home</h1>
      {figures}
      <NextActions actions={actions} compact />
      <GetStarted />
      <PiggyBank compact />
      {reminders}
      <Shortcuts />
      {spending}
      <RadarBanner />
    </div>
  );
}
