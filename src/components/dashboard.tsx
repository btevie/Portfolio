"use client";
import { MoneyStripBar } from "@/components/money-strip";
import { TriageButton } from "@/components/triage-deck";
import { CountUpMoney } from "@/components/count-up";
import Link from "next/link";
import { MESSY_EXAMPLES } from "@/lib/extraction/parsers";
import { useMemo, useState, useSyncExternalStore } from "react";
import { AlertCircle, ArrowRight, CheckCircle2, ChevronRight, Clock3 } from "lucide-react";
import { D, formatMoney } from "@/lib/audit/money";
import { useVendorStats } from "@/lib/data/hooks";
import { hasOwnData } from "@/lib/data/store";
import { Owl } from "@/components/ui/owl";
import { actionQueue, dashboardMetrics, nextActions, stakeByVendor, type NextAction } from "@/lib/data/selectors";
import { SpendBars } from "@/components/spend-bars";
import { VendorMark } from "@/components/vendor-mark";
import { SnoozedList } from "@/components/snooze";
import { Greeting } from "@/components/greeting";
import { ChartEmpty } from "@/components/charts";
import { creditBalanceByCurrency, creditsToResolve, formatBalances } from "@/lib/credits";
import { SampleAuditCard } from "@/components/sample-audit-cta";
import { LinkButton, PageHeader } from "@/components/ui";
import { cn } from "@/lib/cn";
import { motion } from "framer-motion";
import { useStill } from "@/lib/use-still";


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

/**
 * One piece of the page, easing in after the one before it so the dashboard builds up instead of landing all at once.
 * The headline figure gets a longer hold (see HEADLINE_AT) so the eye settles on it first. Still when motion is reduced.
 */
const HEADLINE_AT = 0.55;
function Reveal({ at, className, children, slow = false }: { at: number; className?: string; children: React.ReactNode; slow?: boolean }) {
  const still = useStill();
  return (
    <motion.div className={className}
      initial={still ? false : { opacity: 0, y: slow ? 14 : 8, filter: slow ? "blur(6px)" : "blur(0px)", scale: slow ? 0.97 : 1 }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)", scale: 1 }}
      transition={{ delay: at * 0.2, duration: slow ? 0.5 : 0.3, ease: [0.22, 1, 0.36, 1] }}>
      {children}
    </motion.div>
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
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id="attn-h" className="text-xl font-semibold">What to do next</h2>
        {actions.length > 0 && <Link href="/todo" className="inline-flex min-h-11 items-center px-1 text-sm font-medium text-primary">See all {actions.length}</Link>}
      </div>
      <SnoozedList compact />
      {shown.length === 0 ? (
        <p className="flex gap-3 rounded-xl bg-card p-4 text-sm"><CheckCircle2 className="size-5 shrink-0 text-ok" aria-hidden />Nothing flagged and no follow-ups waiting. Our checks are not a guarantee, so keep reading bills before you pay.</p>
      ) : (
        <ol className="flex flex-1 flex-col gap-2 rounded-3xl bg-card/80 p-3">
          {shown.map((a, i) => {
            const amount = a.amount ? formatMoney(a.amount.value, a.amount.currency) : null;
            const lead = i === 0;
            return (
              <li key={a.id} className={cn("rounded-2xl py-1", lead && "bg-muted/40 px-1")}>
                <Link href={a.href} className="-mx-2 flex items-center gap-3 rounded-xl px-3 py-3 transition-colors active:bg-muted sm:hover:bg-muted/60">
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
                  <div className="px-2 pb-3">
                    <p className="text-sm leading-relaxed">{a.reason}</p>
                    {amount && <p className="mt-0.5 hidden text-xs text-muted-foreground sm:block">{a.kind === "followup" ? "Amount in dispute, not yet received" : "Possible overcharge, not confirmed"}</p>}
                    <LinkButton href={a.href} variant="secondary" className="mt-4 w-full border-transparent bg-card hover:bg-card/70 dark:border-transparent dark:bg-card">{a.cta}<ArrowRight className="size-4" aria-hidden /></LinkButton>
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

const SHADE = ["bg-primary", "bg-primary/60", "bg-primary/35", "bg-primary/20"];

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

  const top = m.atStake[0];
  const headline = top ? formatMoney(top.amount, top.currency) : formatMoney(0, cur);
  const flagged = m.needsReview.length > 0;
  // The split is drawn only when it adds up to the headline figure, so the two can never disagree.
  const splitAgrees = !!top && top.currency === cur && vendors.length > 1 && vendorTotal.minus(top.amount).abs().lt("0.01");
  const parts = splitAgrees
    ? [...vendors.slice(0, 3).map((v) => ({ name: v.vendorName, amount: v.amount })), ...(vendors.length > 3 ? [{ name: `${vendors.length - 3} more`, amount: vendors.slice(3).reduce((a, v) => a.plus(v.amount), D(0)) }] : [])]
      .map((p) => ({ name: p.name, pct: p.amount.div(vendorTotal).times(100).toNumber() }))
    : [];
  const spending = (
          <Reveal at={1.45} className="flex flex-col lg:flex-1 lg:[&>section]:flex lg:[&>section]:flex-1 lg:[&>section]:flex-col">
            <h2 className="sr-only">Spending by month</h2>
            <SpendBars months={m.monthly} format={exactSpend} currency={m.spendCurrency} />
            {m.otherCurrencySpendInvoices > 0 && <p className="mt-2 text-xs text-muted-foreground">Chart shows {m.spendCurrency} only. {m.otherCurrencySpendInvoices} invoice{m.otherCurrencySpendInvoices === 1 ? "" : "s"} in other currencies {m.otherCurrencySpendInvoices === 1 ? "is" : "are"} not included and never added in.</p>}
          </Reveal>
  );
  const figures = (
        <div className="grid min-w-0 grid-cols-1 content-start gap-6">
          <section aria-label="Key figures" className="grid min-w-0 grid-cols-1 gap-7 text-foreground">
            <Reveal at={HEADLINE_AT} slow className="pt-3 text-center">
              <p className="inline-flex items-center justify-center gap-2 text-sm font-medium text-muted-foreground"><Owl size={28} mood={flagged || top ? "alert" : "win"} sparkles={!(flagged || top)} />{flagged || top ? "Possible overcharges to review" : "Bills checked for overcharges"}<span className="rounded-full bg-muted px-2.5 py-1 text-xs">{top?.currency ?? cur}</span></p>
              <Link href="/invoices?status=attention" className={cn("num mx-auto block min-h-11 w-fit max-w-full content-center font-heading leading-none font-semibold tracking-tight break-words", headline.length > 9 ? "text-5xl sm:text-6xl" : "text-[4.25rem] sm:text-[5.75rem]")}>
                <CountUpMoney value={top ? top.amount.toString() : "0"} currency={top?.currency ?? cur} delay={HEADLINE_AT * 0.2} />
              </Link>
            </Reveal>
            <Reveal at={1.2} className="text-center">
              <Link href={flagged ? "/invoices?status=attention" : "/invoices"} className="mx-auto inline-flex min-h-11 items-center gap-2 rounded-full bg-card/60 py-2 pr-4 pl-3 text-sm font-semibold transition-transform hover:bg-card active:scale-[0.98]">
                {flagged || top ? <AlertCircle className="size-5 text-warn" aria-hidden /> : <CheckCircle2 className="size-5 text-ok" aria-hidden />}
                <span data-testid="plain-summary">{flagged ? <>{m.needsReview.length} bill{m.needsReview.length === 1 ? " needs" : "s need"} a closer look</> : "Nothing flagged"}</span>
              </Link>
              {flagged && actions[0]?.reason && <p data-testid="flag-why" className="mx-auto mt-3 max-w-sm text-sm text-muted-foreground"><span className="font-semibold text-foreground">Why: </span>{actions[0].reason}</p>}
              <p className="mt-3 text-xs text-muted-foreground">Based on {m.invoicesChecked} bill{m.invoicesChecked === 1 ? "" : "s"} checked</p>
            </Reveal>
            <Reveal at={1.35}><TriageButton className="flex h-auto min-h-[4.25rem] w-full items-center justify-center rounded-full border-0 bg-primary px-6 text-lg font-semibold text-primary-foreground transition-transform hover:bg-primary active:scale-[0.98]" fallback={<Link href={flagged ? "/invoices?status=attention" : "/invoices/new"} className="flex h-auto min-h-[4.25rem] w-full items-center justify-center rounded-full border-0 bg-primary px-6 text-lg font-semibold text-primary-foreground transition-transform hover:bg-primary active:scale-[0.98]">{flagged ? "Check flagged bills" : "Check a bill"}</Link>} /></Reveal>
            {spending}
            <Reveal at={1.6} className="text-center"><p className="mx-auto w-fit rounded-full bg-card/80 px-4 py-2 text-center text-xs text-muted-foreground"><Link href="/pay-run" className="font-medium text-foreground underline-offset-4 hover:underline">Bills to pay</Link> · Nothing is sent without you.</p></Reveal>
          </section>
        </div>
  );
  if (wide) return (
    <div className="grid w-full min-w-0 grid-cols-1 gap-10">
      <h1 className="sr-only">Home</h1>
      <Reveal at={0}><Greeting className="text-3xl" /></Reveal>
      <Reveal at={0.12}><MoneyStripBar state={state} audits={audits} /></Reveal>
      <div className="grid min-w-0 grid-cols-2 items-start gap-x-14">
        {figures}
        <Reveal at={1.0}><NextActions actions={actions} /></Reveal>
      </div>
      {parts.length > 1 && (
        <details>
          <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">Who the possible overcharge is with</summary>
          <StakeSplit parts={parts} />
        </details>
      )}
    </div>
  );

  return (
    <div className="grid w-full min-w-0 grid-cols-1 gap-9">
      <h1 className="sr-only">Home</h1>
      {/* The sample bar is hidden on this screen on a phone, so say it here. */}
      {state.invoices.some((i) => i.source === "demo") && <p className="-mb-4 w-fit rounded-full border border-line bg-muted px-3 py-1 text-xs font-medium" data-testid="sample-badge">{hasOwnData(state) ? "Includes sample data" : "Sample data, not your bills"}</p>}
      {figures}
      <Reveal at={1.7}><MoneyStripBar state={state} audits={audits} /></Reveal>
      <Reveal at={1.85}><NextActions actions={actions} compact /></Reveal>
    </div>
  );
}
