"use client";
import { Owl } from "@/components/ui/owl";
import { MoneyStripBar } from "@/components/money-strip";
import { TriageButton } from "@/components/triage-deck";
import { CountUpMoney } from "@/components/count-up";
import Link from "next/link";
import { MESSY_EXAMPLES } from "@/lib/extraction/parsers";
import { useEffect, useMemo, useState } from "react";
import { checkedLine } from "@/lib/checked-line";
import { previousVisit, sinceLine } from "@/lib/since-visit";
import { AlertCircle, ArrowRight, ArrowUpRight, CheckCircle2, ChevronRight, Clock3 } from "lucide-react";
import { formatMoney } from "@/lib/audit/money";
import { useVendorStats } from "@/lib/data/hooks";
import { actions as store, hasOwnData } from "@/lib/data/store";
import { dashboardMetrics, nextActions, type NextAction } from "@/lib/data/selectors";
import { VendorMark } from "@/components/vendor-mark";
import { SnoozedList } from "@/components/snooze";
import { Greeting } from "@/components/greeting";
import { TrendCard } from "@/components/home-board";
import { PrivacyToggle } from "@/components/privacy-mode";
import { HeroDrop } from "@/components/landing/hero-drop";
import { ProofCard } from "@/components/landing/proof-card";
import { LinkButton, PageHeader } from "@/components/ui";
import { HomeReminders } from "@/components/home-reminders";
import { cn } from "@/lib/cn";


export const URGENCY = {
  overdue: { label: "Overdue", cls: "bg-bad-bg text-bad ring-bad-line" },
  soon: { label: "Due soon", cls: "bg-warn-bg text-warn ring-warn-line" },
  later: { label: "Not due yet", cls: "bg-muted text-muted-foreground ring-line" },
  paid: { label: "Already paid", cls: "bg-muted text-muted-foreground ring-line" },
} as const;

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
 * Each invoice appears once (findings rolled up). Amounts are possible, not confirmed, and shown per currency.
 * Row anatomy adapted from 21st.dev "Transaction List" (hari): round mark, name and detail, amount on the right.
 */
function NextActions({ actions, checked, compact = false }: { actions: NextAction[]; /** What "nothing flagged" covers. */ checked: string | null; /** Phone: only the next one, with a quieter button, so the hero keeps the single main action. */ compact?: boolean }) {
  const shown = actions.slice(0, compact ? 1 : 3);
  return (
    <section aria-labelledby="attn-h" data-testid="next-actions" className="board-card flex flex-col">
      <div className="-mt-2.5 mb-1.5 flex items-center justify-between gap-3">
        <h2 id="attn-h" className="text-sm font-medium text-muted-foreground">What to do next</h2>
        {actions.length > 0 && <Link href="/todo" className="inline-flex min-h-11 items-center px-1 text-sm font-medium text-primary">See all {actions.length}</Link>}
      </div>
      <SnoozedList compact />
      {shown.length === 0 ? (
        <p className="flex gap-3 rounded-xl bg-muted p-4 text-sm"><CheckCircle2 className="size-5 shrink-0 text-ok" aria-hidden /><span>Nothing flagged and no follow-ups waiting. {checked ?? "Our checks are not a guarantee, so keep reading bills before you pay."}</span></p>
      ) : (
        <ol className="flex flex-col gap-1">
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
                    <LinkButton href={a.href} variant="secondary" className="mt-4 w-full border-transparent bg-card hover:bg-card/70">{a.cta}<ArrowRight className="size-4" aria-hidden /></LinkButton>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <Link href="/pay-run" className="mt-3 flex min-h-11 items-center justify-center rounded-full bg-muted text-sm font-medium">Bills to pay</Link>
    </section>
  );
}

/** Positions in MESSY_EXAMPLES of the bills that are sure to catch something (examples-audit.test.ts), the plainest catch first. */
const CATCHING = [3, 5, 4];

export function Dashboard() {
  const { state, audits } = useVendorStats();
  const m = useMemo(() => dashboardMetrics(state, audits, 6), [state, audits]);
  const cur = m.currency;

  const actions = useMemo(() => nextActions(state, audits), [state, audits]);


  const checked = useMemo(() => (m.needsReview.length ? null : checkedLine(state.invoices, audits, state)), [m, state, audits]);
  const [since, setSince] = useState<number | null>(null);
  useEffect(() => { const t = setTimeout(() => setSince(previousVisit()), 0); return () => clearTimeout(t); }, []);
  const cameBack = sinceLine(state.recovery, since);

  if (!state.invoices.some((i) => !i.isCredit)) {
    return (
      <>
        <PageHeader title="Home" />
        <HomeReminders className="mb-4" />
        <section aria-labelledby="first-h" data-testid="first-run" className="grid gap-8 lg:grid-cols-2 lg:items-center">
          <div>
            <h2 id="first-h" className="text-2xl font-semibold tracking-tight sm:text-3xl">Check your first bill</h2>
            <p className="mt-2 max-w-[40ch] text-base text-muted-foreground">Drop a PDF, photo or spreadsheet. Sums, VAT and repeated lines are checked in seconds. Add the agreed price or an earlier bill to check prices.</p>
            <HeroDrop className="mt-6" label="Choose a bill" sampleLabel="Try sample data" note="Files you add here are read in your browser." />
            <ul aria-label="Try an example" className="mt-5 flex flex-wrap gap-2">
              {CATCHING.map((i) => { const x = MESSY_EXAMPLES[i]; return <li key={x.label}><Link href={`/invoices/new?example=${i}&run=1`} className="inline-flex min-h-11 items-center rounded-full bg-card px-4 text-sm font-medium ring-1 ring-border transition-colors hover:bg-muted">{x.label}</Link></li>; })}
            </ul>
          </div>
          <ProofCard className="mx-auto w-full max-w-md" />
        </section>
      </>
    );
  }

  const top = m.atStake[0];
  const flagged = m.needsReview.length > 0;
  const green = "flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-full border-0 bg-[var(--btn-blue,var(--primary))] px-4 text-sm font-medium text-[var(--btn-blue-fg,var(--primary-foreground))] transition-transform hover:brightness-95 active:scale-[0.98]";
  const column = "flex min-w-0 flex-col gap-4 [&>:last-child]:flex-1";

  return (
    <div className="grid w-full min-w-0 grid-cols-1 gap-4">
      <h1 className="sr-only">Home</h1>
      <div className="hidden pb-2 lg:block"><Greeting className="text-xl" /></div>
      {state.invoices.some((i) => i.source === "demo") && <p className="flex w-fit items-center gap-2 rounded-full bg-card pl-3 text-xs font-medium lg:hidden" data-testid="sample-badge">{hasOwnData(state) ? "Includes sample data" : "Sample data, not your bills"}<button type="button" onClick={() => store.removeSample()} className="min-h-11 cursor-pointer rounded-full px-3 font-semibold text-primary underline underline-offset-2">Remove</button></p>}
      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
        <div className={column}>
          <section aria-label="Key figures" className="board-card relative text-center">
            <div className="flex flex-col items-center">
              <p className="flex flex-col items-center gap-1 text-sm text-muted-foreground"><Owl size={28} mood="still" />{flagged || top ? "Possible overcharges to review" : "Bills checked for overcharges"}</p>
              <PrivacyToggle className="absolute top-2 right-2 size-11 lg:hidden" />
            </div>
            <Link href="/invoices?status=attention" className="num mt-2 block min-h-11 text-[2rem] leading-tight font-semibold break-words">
              <CountUpMoney seenKey="home:at-stake" value={top ? top.amount.toString() : "0"} currency={top?.currency ?? cur} />
            </Link>
            <div className="mt-1 flex flex-col items-center gap-1">
              <Link href={flagged ? "/invoices?status=attention" : "/invoices"} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-chip px-3 text-sm font-medium text-chip-ink">
                <span data-testid="plain-summary">{flagged ? <>{m.needsReview.length} bill{m.needsReview.length === 1 ? " needs" : "s need"} a closer look</> : "Nothing flagged"}</span>
                <ArrowUpRight className="size-4" aria-hidden />
              </Link>
              <span className="text-xs text-muted-foreground">{m.invoicesChecked} bill{m.invoicesChecked === 1 ? "" : "s"} checked</span>
              {checked && <p className="max-w-[44ch] text-xs text-muted-foreground" data-testid="checked-line">{checked}</p>}
              {cameBack && <Link href="/disputes" className="inline-flex min-h-11 items-center text-sm font-semibold text-ok" data-testid="since-visit">{cameBack}</Link>}
            </div>
            <div className="mt-4 flex gap-3">
              <TriageButton className={green} fallback={<Link href={flagged ? "/invoices?status=attention" : "/invoices"} className={green}>{flagged ? "Check flagged bills" : "See bills"}</Link>} />
              <Link href="/invoices/new" className={green}>Check a bill</Link>
            </div>
          </section>
          <MoneyStripBar state={state} audits={audits} className="board-card" />
          <TrendCard title="Monthly spent" months={m.monthly} pick="total" currency={m.spendCurrency} tone="yellow">
            {m.otherCurrencySpendInvoices > 0 && <p className="mt-2 text-xs text-muted-foreground">{m.spendCurrency} only. Other currencies are never added in.</p>}
          </TrendCard>
        </div>
        <div className={column}>
          <NextActions actions={actions} checked={checked} />
        </div>
      </div>
    </div>
  );
}
