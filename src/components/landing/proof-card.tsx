"use client";
import { useState } from "react";
import { D, formatMoney, round2 } from "@/lib/audit/money";

/** A worked example with real minor-unit maths, showing a catch a first upload can make on its own: the same line billed twice. */
const PAYROLL = D("120.00"), FILING = D("75.00"), VAT = D("21");
const withVat = (net: ReturnType<typeof D>) => round2(net.times(VAT.div(100).plus(1)));
const billed = withVat(PAYROLL.plus(FILING.times(2)));
const expected = withVat(PAYROLL.plus(FILING));
const delta = billed.minus(expected);
const m = (v: ReturnType<typeof D>) => formatMoney(v, "EUR");

const DRAFT = `Hello Meridian Accounting, invoice MA-313 lists VAT filing (${m(FILING)}) twice. Please confirm it was done twice, or send a corrected invoice: the difference is ${m(delta)} including VAT.`;

export function ProofCard({ className }: { className?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(DRAFT); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard blocked: the text is on screen to select */ }
  };
  return (
    <figure className={className} aria-label="Example audit">
      <p className="text-sm font-semibold">Meridian Accounting, invoice MA-313</p>
      <p className="text-sm text-muted-foreground">Example with made-up data</p>
      <p className="mt-6 text-sm text-muted-foreground">Possible overcharge</p>
      <p className="text-6xl font-semibold tracking-tight text-primary tabular-nums">{m(delta)}</p>
      <dl className="mt-8 grid grid-cols-2 gap-x-6">
        <div><dt className="text-sm text-muted-foreground">Billed</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{m(billed)}</dd><dd className="text-sm text-muted-foreground">VAT filing listed twice</dd></div>
        <div><dt className="text-sm text-muted-foreground">Should be</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{m(expected)}</dd><dd className="text-sm text-muted-foreground">listed once</dd></div>
      </dl>
      <p className="mt-5 text-sm text-muted-foreground">Lock the prices you agreed, and a later bill that charges more is caught too.</p>
      <details className="mt-2">
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold">Show the working and dispute note</summary>
        <p className="mt-1 text-sm text-muted-foreground tabular-nums">One extra line of {m(FILING)}, plus 21% VAT = {m(delta)}.</p>
        <blockquote className="mt-3 text-sm leading-relaxed">{DRAFT}</blockquote>
        <button type="button" onClick={copy} className="mt-2 inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-2">{copied ? "Copied" : "Copy note"}</button>
      </details>
    </figure>
  );
}
