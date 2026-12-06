"use client";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Owl } from "@/components/ui/owl";
import { formatMoney } from "@/lib/audit/money";
import { daysBetween, parseISO } from "@/lib/audit/normalize";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import type { Currency } from "@/lib/types";
import { BigMoney, Runway } from "./visuals";
import { useMoney } from "./use-money";

const m = (v: string, c: string) => formatMoney(v, c as Currency);

/** Safe to spend until payday: balance, minus bills and renewals due before then, minus what you set aside for goals. */
export function SafeToSpendCard({ compact = false, onSetup }: { compact?: boolean; /** Where the setup form is on this page: switch to it. Without it the button opens the Accounts view of /money. */ onSetup?: () => void }) {
  const { safe, currency, money, day } = useMoney();
  if (!safe.spendableAccounts) {
    return (
      <section aria-label="Safe to spend" className="flex flex-col items-center rounded-3xl bg-card px-8 py-10 text-center ring-1 ring-border">
        <Owl size={72} mood="idle" />
        <p className="mt-3 font-heading text-lg font-semibold">Safe to spend</p>
        <p className="mt-1 max-w-xs text-sm text-muted-foreground">Add a checking balance and your next payday to see what is free to spend each day. Stays in this browser.</p>
        {onSetup
          ? <button type="button" onClick={onSetup} className="mt-4 inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground">Set it up <ArrowRight className="size-4" aria-hidden /></button>
          : <Link href="/money?tab=accounts" className="mt-4 inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground">Set it up <ArrowRight className="size-4" aria-hidden /></Link>}
      </section>
    );
  }
  const neg = safe.short;
  const billDays = new Set([...safe.bills, ...safe.subs].map((o) => daysBetween(parseISO(day) ?? 0, parseISO(o.date) ?? 0)).filter((d) => d >= 0));
  return (
    <section aria-label="Safe to spend" data-testid="safe-to-spend" className={cn("rounded-3xl p-6 ring-1 sm:p-8", neg ? "bg-bad-bg ring-bad-line" : "bg-card ring-border")}>
      <p className="text-sm text-muted-foreground">Safe to spend until payday</p>
      <BigMoney value={m(safe.safe, currency)} className={cn("num mt-1 font-heading text-5xl font-semibold tracking-tight sm:text-6xl", neg && "text-bad")} data-testid="safe-amount" />
      <p className="mt-2 flex flex-wrap items-center gap-x-2 text-sm" data-testid="safe-daily">
        <span className={cn("size-2 rounded-full", neg ? "bg-bad" : "bg-ok")} aria-hidden />
        {neg ? <strong>You are short before payday. Move money or pay later.</strong> : <><strong>On track</strong><span className="text-muted-foreground">·</span><span><strong className="num">{m(safe.daily, currency)}</strong> a day</span></>}
      </p>
      <p className="mt-0.5 text-sm text-muted-foreground">Payday {safe.days === 1 ? "tomorrow" : `in ${safe.days} days`}{safe.paydaySet ? "" : " (not set, using month end)"}</p>
      {!compact && (
        <div className="mt-4 rounded-2xl bg-muted/60 p-4">
          <div className="mb-2 flex items-baseline justify-between text-sm"><span className="font-medium">Runway to payday</span><span className="num text-muted-foreground">{m(neg ? "0.00" : safe.safe, currency)} left</span></div>
          <Runway days={safe.days} billDays={billDays} />
          <div className="mt-1.5 flex justify-between text-xs text-muted-foreground"><span className="font-medium text-primary">Today</span><span>{fmtDate(safe.payday)}</span></div>
        </div>
      )}
      {!compact && (
        <dl className="num mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {([["Available", m(safe.available, currency)], ["Bills due", `−${m(safe.billsTotal, currency)}`], ["Renewals", `−${m(safe.subsTotal, currency)}`], ["Goals", `−${m(safe.goalsReserve, currency)}`]] as const).map(([k, v]) => (
            <div key={k} className="rounded-2xl bg-muted/50 px-3 py-2.5"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="mt-0.5 text-sm font-semibold">{v}</dd></div>
          ))}
        </dl>
      )}
      {safe.otherCurrency > 0 && <p className="mt-2 text-xs text-muted-foreground">{safe.otherCurrency} account{safe.otherCurrency === 1 ? "" : "s"} in other currencies not included.</p>}
      {compact && <Link href="/money" className="mt-1 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary">Details <ArrowRight className="size-4" aria-hidden /></Link>}
      {!money.payday && <p className="mt-2 text-xs text-muted-foreground">No payday set, so the window runs to the end of the month.</p>}
    </section>
  );
}
