"use client";
import { fmtDate } from "@/lib/format";
import { sharePct } from "@/lib/format";
import { useState } from "react";
import { Disclosure } from "@/components/ui";
import { D, Decimal, formatMoney } from "@/lib/audit/money";
import { useAppState } from "@/lib/data/store";
import { isSimulated } from "@/lib/evidence";
import { billStamps, breakdown, CHIPS, correctionDiff, receiptText, settlement, type ChipId, type Part } from "@/lib/polish";
import { cn } from "@/lib/cn";
import type { Invoice } from "@/lib/types";

const FILL: Record<Part["key"], string> = { base: "bg-primary", fees: "bg-primary/55", tax: "bg-foreground/30", disputed: "flag-fill", paid: "bg-primary", rest: "bg-foreground/15" };

/** One stacked bar. Each segment answers to hover, focus and tap, and the key below repeats every figure in words. */
function Bar({ label, parts, currency }: { label: string; parts: Part[]; currency: string }) {
  const [at, setAt] = useState<Part["key"] | null>(null);
  const shown = parts.filter((p) => p.amount.gt(0));
  const sum = shown.reduce((a, p) => a.plus(p.amount), D(0));
  if (sum.lte(0)) return null;
  const text = (p: Part) => `${p.label}: ${formatMoney(p.amount.toFixed(2), currency)} (${sharePct(p.amount.div(sum).toNumber())})`;
  const picked = shown.find((p) => p.key === at);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground"><span>{label}</span><span aria-live="polite" className="num text-right font-medium text-foreground">{picked ? text(picked) : ""}</span></div>
      <div className="mt-1 flex h-6 gap-0.5 overflow-hidden rounded-full">
        {shown.map((p) => <button key={p.key} type="button" aria-label={text(p)} title={text(p)} onPointerEnter={() => setAt(p.key)} onPointerLeave={() => setAt(null)} onFocus={() => setAt(p.key)} onBlur={() => setAt(null)} onClick={() => setAt(p.key)}
          className={cn("h-full min-w-1.5 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", FILL[p.key])} style={{ flexGrow: p.amount.div(sum).toNumber(), flexBasis: 0 }} />)}
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {shown.map((p) => <li key={p.key} className="flex items-center gap-1.5"><span aria-hidden className={cn("size-2.5 rounded-sm", FILL[p.key])} />{p.label} <span className="num font-semibold">{formatMoney(p.amount.toFixed(2), currency)}</span></li>)}
      </ul>
    </div>
  );
}

function Bars({ bills, atRisk }: { bills: Invoice[]; atRisk: (i: Invoice) => Decimal }) {
  const b = breakdown(bills, atRisk);
  const currency = bills[0].currency;
  return (
    <div className="grid gap-4">
      <Bar label="What it is made of" parts={b.cost} currency={currency} />
      <Bar label="Where it stands" parts={b.standing} currency={currency} />
      {!b.adds && <p className="text-xs text-warn">The stated parts do not add up to the stated total ({formatMoney(b.total.toFixed(2), currency)}), so the first bar shows the parts as printed.</p>}
    </div>
  );
}

export function CostBar({ bills, atRisk }: { bills: Invoice[]; atRisk: (i: Invoice) => Decimal }) {
  if (!bills.length) return null;
  return <section aria-label="Where did the money go" className="mb-4 rounded-xl bg-card p-4"><h2 className="mb-3 text-sm font-semibold">Where did the money go?</h2><Bars bills={bills} atRisk={atRisk} /></section>;
}

/** The same bar over whatever the list is showing, one currency at a time. */
export function PeriodBreakdown({ rows }: { rows: { invoice: Invoice; amountAtRisk: Decimal }[] }) {
  const real = rows.filter((r) => !r.invoice.isCredit && !isSimulated(r.invoice));
  const currencies = [...new Set(real.map((r) => r.invoice.currency))];
  const [pick, setPick] = useState("");
  const cur = currencies.includes(pick) ? pick : currencies[0];
  if (!cur) return null;
  const mine = real.filter((r) => r.invoice.currency === cur);
  const risk = new Map(mine.map((r) => [r.invoice.id, r.amountAtRisk]));
  return (
    <Disclosure className="mt-3 bg-muted/60" title="Where did the money go?" subtitle={`${mine.length} bill${mine.length === 1 ? "" : "s"} shown, ${cur}`}>
      {currencies.length > 1 && <div role="group" aria-label="Currency" className="mb-3 flex gap-1">{currencies.map((c) => <button key={c} type="button" aria-pressed={c === cur} onClick={() => setPick(c)} className="min-h-9 cursor-pointer rounded-full px-3 text-xs ring-1 ring-line aria-pressed:bg-card">{c}</button>)}</div>}
      <Bars bills={mine.map((r) => r.invoice)} atRisk={(i) => risk.get(i.id) ?? D(0)} />
    </Disclosure>
  );
}

export function QuickChips({ active, counts, onChange }: { active: ChipId[]; counts: Record<ChipId, number>; onChange: (next: ChipId[]) => void }) {
  return (
    <div role="group" aria-label="Quick filters" className="-mx-1 mt-2 flex gap-1.5 overflow-x-auto px-1 py-1 lg:flex-wrap">
      {CHIPS.map((c) => {
        const on = active.includes(c.id);
        return <button key={c.id} type="button" aria-pressed={on} disabled={!on && counts[c.id] === 0} title={c.id === "unencrypted" ? "Bills saved without the passphrase lock. The lock covers all bills or none." : c.id === "over50" ? "Euro bills above €50. Other currencies are not converted." : undefined}
          onClick={() => onChange(on ? active.filter((x) => x !== c.id) : [...active, c.id])}
          className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium ring-1 ring-line outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-foreground aria-pressed:text-background disabled:cursor-default disabled:opacity-40 sm:h-9">{c.label}<span className="num opacity-70">{counts[c.id]}</span></button>;
      })}
    </div>
  );
}

const STAMP: Record<string, string> = { "OVERCHARGE FLAGGED": "text-warn border-current", DISPUTED: "text-warn border-current", SETTLED: "text-ok border-current", PAID: "text-ok border-current" };

export function ReceiptPreview({ inv, atRisk }: { inv: Invoice; atRisk: Decimal }) {
  const { recovery } = useAppState();
  const [raw, setRaw] = useState(false);
  const m = (v: string) => formatMoney(v, inv.currency);
  return (
    <Disclosure className="mb-4" title="Receipt preview" subtitle="Stamped summary of the saved figures">
      <div role="group" aria-label="Receipt view" className="mb-3 flex gap-1">
        {([[false, "Line items"], [true, "Plain text"]] as const).map(([v, label]) => <button key={label} type="button" aria-pressed={raw === v} onClick={() => setRaw(v)} className="min-h-11 cursor-pointer rounded-full px-4 text-xs font-medium ring-1 ring-line aria-pressed:bg-foreground aria-pressed:text-background sm:min-h-9">{label}</button>)}
      </div>
      <div data-testid="receipt" className="receipt-edge mx-auto max-w-sm bg-muted px-5 py-7 font-mono text-xs">
        <ul aria-label="Stamps" className="mb-3 flex flex-wrap justify-center gap-2 empty:hidden">
          {billStamps(inv, recovery, atRisk).map((s) => <li key={s} className={cn("-rotate-3 rounded border-2 px-2 py-0.5 font-bold tracking-wider", STAMP[s])}>{s}</li>)}
        </ul>
        {raw ? <pre className="whitespace-pre-wrap break-words">{receiptText(inv)}</pre> : (
          <>
            <p className="text-center text-sm font-bold">{inv.vendorName}</p>
            <p className="text-center">{inv.number} · {fmtDate(inv.date)}</p>
            <ul className="mt-3 border-y border-dashed border-foreground/30 py-2">
              {inv.lineItems.map((l) => <li key={l.id} className="flex justify-between gap-3 py-0.5"><span className="min-w-0 break-words">{l.description}{l.quantity !== "1" && ` × ${l.quantity}`}</span><span className="shrink-0">{m(l.total)}</span></li>)}
            </ul>
            <p className="mt-2 flex justify-between"><span>Tax</span><span>{m(inv.taxAmount)}</span></p>
            <p className="flex justify-between text-sm font-bold"><span>TOTAL</span><span>{m(inv.total)}</span></p>
          </>
        )}
      </div>
      <p className="mt-2 text-center text-xs text-muted-foreground">Rebuilt from saved figures. Overbill does not keep your original file or its text.</p>
    </Disclosure>
  );
}

/** Shown only when there is something to compare: hand corrections, or money recorded as returned. */
export function BillDiff({ inv }: { inv: Invoice }) {
  const { recovery } = useAppState();
  const rows = correctionDiff(inv);
  const back = settlement(inv, recovery);
  if (!rows.length && !back) return null;
  const m = (v: string) => formatMoney(v, inv.currency);
  const all = [
    ...rows.map((r) => ({ label: r.label, before: r.money ? m(r.before) : r.before, after: r.money ? m(r.after) : r.after })),
    ...(back ? [{ label: "Total after money returned", before: m(back.original.toFixed(2)), after: m(back.adjusted.toFixed(2)) }] : []),
  ];
  return (
    <section aria-label="Before and after" className="mb-4 rounded-xl bg-card p-4">
      <h2 className="text-sm font-semibold">Before and after</h2>
      {back && <p className="mt-0.5 text-xs text-muted-foreground">{m(back.returned.toFixed(2))} recorded as credited or received. Promises are not counted.</p>}
      <ul className="mt-2 divide-y divide-line">
        {all.map((r) => (
          <li key={r.label} className="py-2">
            <p className="text-xs text-muted-foreground">{r.label}</p>
            <div className="num mt-1 grid grid-cols-2 gap-2 text-sm">
              <p className="rounded-lg bg-muted px-3 py-1.5 break-words"><span className="block text-xs text-muted-foreground">Before</span><del>{r.before}</del></p>
              <p className="rounded-lg bg-ok-bg px-3 py-1.5 break-words"><span className="block text-xs text-muted-foreground">After</span><ins className="font-semibold no-underline">{r.after}</ins></p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
