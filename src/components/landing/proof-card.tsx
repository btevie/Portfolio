"use client";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Check, Copy } from "lucide-react";
import { D, formatMoney, round2 } from "@/lib/audit/money";

/** A worked example with real minor-unit maths (the same figures as the sample set's Meridian bill), so the card shows proof, not a picture. */
const HOURS = D("8"), RATE_BILLED = D("95.00"), RATE_AGREED = D("85.00"), VAT = D("21");
const withVat = (net: ReturnType<typeof D>) => round2(net.times(VAT.div(100).plus(1)));
const billed = withVat(HOURS.times(RATE_BILLED));
const expected = withVat(HOURS.times(RATE_AGREED));
const delta = billed.minus(expected);
const m = (v: ReturnType<typeof D>) => formatMoney(v, "EUR");

const DRAFT = `Hello Meridian Accounting, invoice MA-313 bills 8 h of bookkeeping at ${m(RATE_BILLED)}/h. Our engagement letter says ${m(RATE_AGREED)}/h. Please send a corrected invoice: the difference is ${m(delta)} including VAT.`;

export function ProofCard({ className }: { className?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(DRAFT); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard blocked: the text is on screen to select */ }
  };
  return (
    <figure className={className} aria-label="Example audit">
      <div className="overflow-hidden rounded-3xl bg-card text-card-foreground shadow-[0_24px_60px_-20px_rgba(0,0,0,0.45)] ring-1 ring-black/5">
        <div className="flex items-center justify-between gap-3 border-b px-5 py-3.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">Meridian Accounting · MA-313</p>
            <p className="text-xs text-muted-foreground">Example audit, fictional data</p>
          </div>
          <span className="shrink-0 rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-800 dark:bg-red-950 dark:text-red-200">Overcharged</span>
        </div>
        <div className="px-5 pt-4">
          <p className="text-sm text-muted-foreground">Bookkeeping &amp; reporting, 8 h</p>
          <dl className="mt-3 grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-muted/70 p-3"><dt className="text-xs font-medium text-muted-foreground">Billed</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{m(billed)}</dd><dd className="text-xs text-muted-foreground tabular-nums">{m(RATE_BILLED)}/h + 21% VAT</dd></div>
            <div className="rounded-2xl bg-muted/70 p-3"><dt className="text-xs font-medium text-muted-foreground">Expected</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{m(expected)}</dd><dd className="text-xs text-muted-foreground tabular-nums">{m(RATE_AGREED)}/h per contract</dd></div>
          </dl>
          <div className="mt-3 flex items-baseline justify-between gap-3 rounded-2xl bg-red-50 px-4 py-3 dark:bg-red-950/50">
            <span className="text-sm font-medium text-red-900 dark:text-red-100">Overcharge</span>
            <span className="text-2xl font-semibold text-red-700 tabular-nums dark:text-red-300">+{m(delta)}</span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground tabular-nums">8 × {m(RATE_BILLED.minus(RATE_AGREED))} = {m(HOURS.times(RATE_BILLED.minus(RATE_AGREED)))}, plus 21% VAT = {m(delta)}. Exact to the cent.</p>
        </div>
        <div className="mt-4 border-t bg-muted/40 px-5 py-4">
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Dispute draft</p>
          <blockquote className="mt-2 text-[13px] leading-relaxed text-foreground/90">{DRAFT}</blockquote>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
            <button type="button" onClick={copy} className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-full bg-foreground px-4 text-sm font-semibold text-background transition-opacity hover:opacity-90 active:scale-[0.97]">
              {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}{copied ? "Copied" : "Copy draft"}
            </button>
            <Link href="/demo?to=top" className="group inline-flex min-h-11 items-center gap-1 text-sm font-semibold hover:underline">See it on a sample<ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden /></Link>
          </div>
        </div>
      </div>
    </figure>
  );
}
