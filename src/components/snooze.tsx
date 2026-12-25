"use client";
import Link from "next/link";
import { AlarmClock } from "lucide-react";
import { useState } from "react";
import { actions, useAppState } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { fmtDate } from "@/lib/format";
import { isSnoozed, snoozeOptions } from "@/lib/polish";
import { cn } from "@/lib/cn";
import type { AppState } from "@/lib/types";

const pill = "inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full bg-muted px-3 text-xs font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9";

/** "Remind me later" for one bill or case. Once snoozed it shows a single pill with the day it comes back. */
export function SnoozeControl({ itemKey, dueDate, what, className, iconOnly }: { itemKey: string; dueDate?: string; what: string; className?: string; /** A round button beside a row; the choices wrap onto their own line. */ iconOnly?: boolean }) {
  const state = useAppState();
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState("");
  const [error, setError] = useState("");
  const now = today();
  const until = state.snoozes?.[itemKey];
  const save = (date: string) => { const e = actions.snooze(itemKey, date); setError(e ?? ""); if (!e) setOpen(false); };
  if (isSnoozed(state.snoozes, itemKey, now)) {
    return <p className={cn("flex flex-wrap items-center gap-2", className)}><span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-medium"><AlarmClock className="size-3.5" aria-hidden />Snoozed until {fmtDate(until!)}</span><button type="button" className={pill} onClick={() => actions.snooze(itemKey, null)}>Wake now</button></p>;
  }
  return (
    <div className={className}>
      <button type="button" aria-expanded={open} aria-label={`Remind me later about ${what}`} title={iconOnly ? "Remind me later" : undefined} className={cn(pill, iconOnly && "size-11 shrink-0 justify-center bg-transparent px-0 text-muted-foreground sm:min-h-11")} onClick={() => setOpen((o) => !o)}><AlarmClock className={iconOnly ? "size-[18px]" : "size-3.5"} aria-hidden />{!iconOnly && "Remind me later"}</button>
      {open && (
        <div role="group" aria-label="Snooze until" className={cn("flex flex-wrap items-center gap-2", iconOnly ? "basis-full px-4 pb-3 sm:px-5" : "mt-2")}>
          {snoozeOptions(now, dueDate).map((o) => <button key={o.label} type="button" className={pill} onClick={() => save(o.until)}>{o.label}</button>)}
          <label className="flex items-center gap-2 text-xs">Custom date<input type="date" min={now} value={custom} onChange={(e) => setCustom(e.target.value)} className="h-11 rounded-xl border border-input bg-card px-2 sm:h-9" /></label>
          <button type="button" className={pill} disabled={!custom} onClick={() => save(custom)}>Snooze</button>
          {error && <p role="alert" className="w-full text-xs text-bad">{error}</p>}
        </div>
      )}
    </div>
  );
}

function snoozed(state: AppState) {
  const now = today();
  return Object.entries(state.snoozes ?? {}).filter(([k]) => isSnoozed(state.snoozes, k, now)).flatMap(([key, until]) => {
    const [kind, id] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
    const item = kind === "inv" ? state.invoices.find((i) => i.id === id) : state.recovery.find((c) => c.id === id && c.status !== "dismissed" && c.status !== "recovered");
    return item ? [{ key, until, name: item.vendorName, href: kind === "inv" ? `/invoices/${id}` : `/disputes?case=${encodeURIComponent(id)}` }] : [];
  });
}

/** What is put off, so nothing disappears without a trace. */
export function SnoozedList({ compact = false }: { compact?: boolean }) {
  const state = useAppState();
  const items = snoozed(state);
  if (!items.length) return null;
  if (compact) return <Link href="/todo" className="mb-2 inline-flex min-h-11 items-center gap-1.5 rounded-full bg-card px-3 text-xs font-medium"><AlarmClock className="size-3.5" aria-hidden />{items.length} snoozed</Link>;
  return (
    <details className="mb-5 rounded-xl bg-card px-4 py-1 text-sm">
      <summary className="min-h-11 cursor-pointer py-3 font-medium">Snoozed ({items.length})</summary>
      <ul className="divide-y divide-line">
        {items.map((i) => <li key={i.key} className="flex flex-wrap items-center justify-between gap-2 py-2"><Link href={i.href} className="font-medium hover:underline">{i.name}</Link><span className="flex items-center gap-2 text-xs text-muted-foreground">Back {fmtDate(i.until)}<button type="button" className={pill} onClick={() => actions.snooze(i.key, null)}>Wake now</button></span></li>)}
      </ul>
    </details>
  );
}
