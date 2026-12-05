"use client";
import Link from "next/link";
import { useState } from "react";
import { BillsTabs } from "@/components/bills-tabs";
import { Playbook } from "@/components/playbook";
import { Button, Card, Disclosure, Field, fieldClass, PageHeader } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { downloadBlob } from "@/lib/download";
import { deadlinesCalendar } from "@/lib/calendar";
import { actions, useAppState } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { fmtDate } from "@/lib/format";
import { addDays, calendarEvents, EVENT_LABEL, prefsOf, subscriptions, type CalendarEvent } from "@/lib/subs";
import { addMonths } from "@/lib/insights/radar";
import { cn } from "@/lib/cn";

const label = (e: CalendarEvent) => `${e.vendorName}: ${EVENT_LABEL[e.kind]}${e.amount ? ` ${formatMoney(e.amount, e.currency!)}` : ""}`;

function Month({ events, now }: { events: CalendarEvent[]; now: string }) {
  const [offset, setOffset] = useState(0);
  const first = addMonths(`${now.slice(0, 7)}-01`, offset);
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const count = Number(addDays(addMonths(first, 1), -1).slice(8));
  const [picked, setPicked] = useState<string | null>(null);
  const on = (d: string) => events.filter((e) => e.date === d);
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2"><Button size="sm" disabled={offset === 0} onClick={() => setOffset(offset - 1)}>Previous</Button><h2 className="text-sm font-semibold">{new Date(`${first}T00:00:00Z`).toLocaleString("en", { month: "long", year: "numeric", timeZone: "UTC" })}</h2><Button size="sm" disabled={offset === 11} onClick={() => setOffset(offset + 1)}>Next</Button></div>
      <div className="mt-3 grid grid-cols-7 gap-1 text-center text-xs">
        {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => <span key={d} className="text-muted-foreground">{d}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`l${i}`} />)}
        {Array.from({ length: count }, (_, i) => { const date = addDays(first, i), n = on(date).length; return <button key={date} type="button" disabled={!n} aria-pressed={picked === date} aria-label={`${fmtDate(date)}${n ? `, ${n} item${n === 1 ? "" : "s"}` : ""}`} onClick={() => setPicked(date)} className={cn("num min-h-10 rounded-lg", n ? "cursor-pointer bg-warn-bg font-semibold text-warn aria-pressed:ring-2 aria-pressed:ring-ring" : "text-muted-foreground", date === now && "ring-1 ring-border")}>{i + 1}</button>; })}
      </div>
      {picked && <ul className="mt-3 space-y-1 text-sm" aria-live="polite">{on(picked).map((e, i) => <li key={i}><Link href={`/vendors/${e.vendorId}`} className="underline">{label(e)}</Link></li>)}</ul>}
    </Card>
  );
}

export function SubscriptionsView() {
  const s = useAppState();
  const now = today();
  const [span, setSpan] = useState<30 | 90>(30);
  const year = calendarEvents(s, now, 366), next = year.filter((e) => e.daysAway <= span);
  const subs = subscriptions(s, now), zombies = subs.filter((x) => x.zombie), prefs = prefsOf(s);
  const exportIcs = () => downloadBlob(deadlinesCalendar(next.map((e, i) => ({ id: `sub-${e.vendorId}-${e.kind}-${i}`, date: e.date, label: EVENT_LABEL[e.kind], source: "Overbill subscriptions", title: label(e) }))), "overbill-renewals.ics", "text/calendar");
  return (
    <div className="grid min-w-0 gap-4">
      <BillsTabs />
      <PageHeader title="Subscriptions" />
      <section aria-labelledby="zombie-h"><h2 id="zombie-h" className="mb-2 text-lg font-semibold">Zombie radar</h2>
        {zombies.length === 0 ? <p className="rounded-xl bg-card p-4 text-sm">No recurring charge is waiting for review.</p> : <ul className="divide-y divide-line rounded-xl bg-card px-4">{zombies.map((z) => <li key={z.vendorId} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"><Link href={`/vendors/${z.vendorId}`} className="font-semibold hover:underline">{z.name}</Link><span className="num">{formatMoney(z.amount, z.currency)} {z.cadence}</span><span className="w-full text-xs text-muted-foreground">Billing since {fmtDate(z.since)}. Do you still want it?</span><Button size="sm" onClick={() => actions.setSubscription(z.vendorId, { reviewedOn: now })}>Yes, still want it</Button></li>)}</ul>}
      </section>
      <section aria-labelledby="next-h"><div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 id="next-h" className="text-lg font-semibold">Coming up</h2><div role="group" aria-label="Range" className="flex gap-1">{([30, 90] as const).map((n) => <Button key={n} size="sm" variant={span === n ? "primary" : "secondary"} aria-pressed={span === n} onClick={() => setSpan(n)}>{n} days</Button>)}<Button size="sm" disabled={!next.length} onClick={exportIcs}>Add to calendar</Button></div></div>
        {next.length === 0 ? <p className="rounded-xl bg-card p-4 text-sm">Nothing dated in this range. Add renewal dates on a vendor page.</p> : <ol className="divide-y divide-line rounded-xl bg-card px-4">{next.map((e, i) => <li key={i} className="flex justify-between gap-3 py-2.5 text-sm"><Link href={`/vendors/${e.vendorId}`} className="min-w-0 break-words hover:underline">{label(e)}</Link><span className={cn("num shrink-0 text-xs", e.kind !== "bill" && prefs.alertDays.some((d) => e.daysAway <= d) ? "font-semibold text-bad" : "text-muted-foreground")}>{fmtDate(e.date)}</span></li>)}</ol>}
      </section>
      <Month events={year} now={now} />
      <Disclosure title="Alerts and free trials" subtitle={`Alerts ${prefs.alertDays.join(", ") || "off"} days before`}>
        <div role="group" aria-label="Alert days" className="flex flex-wrap gap-2">{[14, 7, 3, 1].map((d) => <Button key={d} size="sm" variant={prefs.alertDays.includes(d) ? "primary" : "secondary"} aria-pressed={prefs.alertDays.includes(d)} onClick={() => actions.setAlertDays(prefs.alertDays.includes(d) ? prefs.alertDays.filter((x) => x !== d) : [...prefs.alertDays, d])}>{d} days</Button>)}</div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">{s.vendors.map((v) => <Field key={v.id} label={`${v.name}: free trial ends`} htmlFor={`trial-${v.id}`}><input id={`trial-${v.id}`} type="date" className={fieldClass} value={prefs.vendors[v.id]?.trialEnds ?? ""} onChange={(e) => actions.setSubscription(v.id, { trialEnds: e.target.value || undefined })} /></Field>)}</div>
      </Disclosure>
      <Playbook />
    </div>
  );
}
