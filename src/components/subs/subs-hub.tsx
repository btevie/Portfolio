"use client";
import { PriceHike } from "@/components/ui/domain-icons";
import { senderName } from "@/lib/sender";
import { celebrate } from "@/lib/celebrate";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useEffect } from "react";
import { BellRing, CalendarClock, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Download, Ghost, Handshake, Plus, Repeat, Scissors, Undo2 } from "lucide-react";
import { WatchView } from "@/components/parity/watch-view";
import { PlaybookView } from "@/components/parity/playbook-view";
import { DealGuard } from "@/components/guard/deal-guard";
import { RailPanel } from "@/components/guard/rail-panel";
import { SovereigntyCard } from "@/components/guard/sovereignty-card";
import { openDealAlerts } from "@/lib/guard/deals";
import { postCancelCharges } from "@/lib/guard/rails";
import { Button, Card, Disclosure, EmptyState, Field, fieldClass, PageHeader, Pill, PillTabs, SectionHeader } from "@/components/ui";
import { DebitWatch } from "@/components/debit-watch";
import { SlideView } from "@/components/ui/slide-view";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { downloadBlob } from "@/lib/download";
import { privacyModeOn, redactForShare } from "@/security/share-redact";
import { copySensitive } from "@/lib/clipboard";
import { fmtDate } from "@/lib/format";
import { StakeNote } from "@/components/stake-note";
import { cancelStake } from "@/lib/stakes";
import { isCurrency } from "@/lib/currencies";
import { allSubs, percentSplit, CADENCE_LABEL, actionStrip, cutoffsInMonth, DEFAULT_NOTICE, hikeDelta, isHike, RAILS, renewalsInMonth, subsCsv, summarize, upcomingRenewals, type Cadence, type Mark, type Rail, type Sub } from "@/lib/subs/engine";
import { SERVICE_NAMES } from "@/lib/subs/service-names";
import type { PlayContext } from "@/lib/parity/playbooks";
import { catLabel, MonthGrid, Mono } from "./visuals";
import { EnvelopeTile, MonthPill, RingHero, TONES } from "./budget-style";
import { motion } from "framer-motion";
import { subActions, useSubStore } from "@/lib/subs/store";
import { cn } from "@/lib/cn";
import { Fold } from "./fold";
import { AirlockPanel, InsightsCards, Ladder, RepeatBadge, UsageControl } from "./defense-ui";
import { costPerUse, isLowValue, usageText } from "@/lib/subs/defense";

const PAGE = 4;
type Tab = "all" | "calendar" | "price" | "deals" | "add";
const TAB_ORDER: readonly Tab[] = ["all", "calendar", "price", "deals", "add"];
type Filter = "all" | "hikes" | "soon" | "lowvalue" | "cancel" | "zombie";
const money = (n: number, c: string) => formatMoney(n, c as never);
const when = (d: number) => (d < 0 ? `${-d}d overdue` : d === 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`);

function Spark({ points, up }: { points: number[]; up: boolean }) {
  if (points.length < 2) return <span className="w-16 text-xs text-subtle" aria-hidden>1 bill</span>;
  const min = Math.min(...points), max = Math.max(...points), span = max - min || 1;
  const d = points.map((p, i) => `${i ? "L" : "M"}${(i / (points.length - 1)) * 62 + 1},${22 - ((p - min) / span) * 20}`).join(" ");
  return <svg viewBox="0 0 64 24" className="h-6 w-16 shrink-0" role="img" aria-label={`Price history, ${points.length} bills`}><path d={d} fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={up ? "stroke-warn" : "stroke-primary"} /></svg>;
}

function MarkButtons({ s }: { s: Sub }) {
  const set = (m: Mark) => {
    subActions.mark(s.key, s.mark === m ? null : m);
    if (m === "cancelled" && s.mark !== m) celebrate({ kind: "step", message: `${s.name} marked cancelled${s.source === "bills" ? ". A later bill will be flagged" : ""}` }); // hand-typed plans have no bills to watch
  };
  const b = (m: Mark, label: string) => <button key={m} type="button" data-haptic={m === "cancel" ? "heavy" : "light"} aria-pressed={s.mark === m} onClick={() => set(m)}
    className={cn("inline-flex min-h-9 cursor-pointer items-center rounded-full border px-3 text-xs font-medium pointer-coarse:min-h-11", s.mark === m ? "border-transparent bg-selected text-background" : "border-line text-muted-foreground hover:bg-muted")}>{label}</button>;
  return <div role="group" aria-label={`What to do about ${s.name}`} className="flex flex-wrap gap-2">{b("keep", "Keep")}{b("cancel", "Want to cancel")}{b("cancelled", "Cancelled")}</div>;
}

const cat = (s: Sub): PlayContext["category"] => (s.category === "manual" ? "subscription" : s.category);

/** The rate-rollback letter: old and new price, the bill the rise started on, and what the higher rate has cost since. */
function pushbackContext(s: Sub, sender: string): PlayContext {
  const h = s.hike!;
  return { kind: "price_increase", category: cat(s), vendorName: s.name, currency: s.currency, sender, amount: h.excess.toFixed(2),
    detail: `My ${CADENCE_LABEL[s.cadence].toLowerCase()} charge rose from ${money(h.prior, s.currency)} to ${money(h.current, s.currency)} (+${h.pct}%), starting with the bill dated ${h.startDate}. Since then I have paid ${h.cycles} bill${h.cycles === 1 ? "" : "s"} at the higher rate, ${money(h.excess, s.currency)} more in total. I ask for a return to ${money(h.prior, s.currency)} and a credit of ${money(h.excess, s.currency)}.` };
}
const cancelContext = (s: Sub, sender: string): PlayContext => ({ kind: "overlap", category: cat(s), vendorName: s.name, currency: s.currency, sender,
  detail: `I want to cancel my ${CADENCE_LABEL[s.cadence].toLowerCase()} plan (${money(s.amount, s.currency)}) before the next charge on ${s.nextDate}. Please confirm the cancellation date in writing and that no further charges will be taken.` });

function SubRow({ s, sender, focus }: { s: Sub; sender: string; focus?: number }) {
  const hike = isHike(s);
  const hd = hikeDelta(s);
  const ref = useRef<HTMLLIElement>(null);
  const gone = s.mark === "cancelled";
  const [open, setOpen] = useState(false);
  const [resume, setResume] = useState("");
  const [panel, setPanel] = useState<"pushback" | "cancel" | null>(null);
  const show = (p: "pushback" | "cancel") => { setOpen(true); setPanel(panel === p && open ? null : p); };
  const wantCancel = s.mark === "cancel";
  // A click on a price-hike alert lands here: open this plan with its push-back letter ready.
  const [seen, setSeen] = useState<number | undefined>(undefined);
  if (focus && focus !== seen) { setSeen(focus); setOpen(true); setPanel("pushback"); }
  useEffect(() => { if (focus) ref.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [focus]);
  const act = "inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium pointer-coarse:min-h-11";
  return (
    <li ref={ref} data-nav-row tabIndex={-1} className={cn("px-3 py-1 sm:px-4", gone && !s.zombie && "opacity-60")}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-xl px-1 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Mono name={s.name} size={36} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"><strong className={cn("text-[0.95rem]", gone && "line-through")}>{s.name}</strong>
            {hike && <Pill tone="warn" title={`Was ${money(s.hike!.prior, s.currency)}, now ${money(s.hike!.current, s.currency)}`}><PriceHike className="mr-1 size-3" aria-hidden />+{hd.pct}%{hd.perMonth > 0 && <> · +{money(hd.perMonth, s.currency)}/mo</>}</Pill>}
            {open && <RepeatBadge s={s} asOf={today()} />}{open && s.usage && !gone && <Pill tone={isLowValue(s) ? "warn" : "neutral"} title={usageText(s, (n) => money(n, s.currency)) ?? undefined}>{costPerUse(s)?.perUse == null ? "Unused" : `${money(costPerUse(s)!.perUse!, s.currency)} / use`}</Pill>}{(s.railLabel ?? s.rail) && <Pill title="How this plan is paid">{s.railLabel ?? s.rail}</Pill>}
            {s.trialDaysLeft !== undefined && s.trialDaysLeft >= 0 && <Pill tone={s.trialDaysLeft <= 3 ? "bad" : "warn"}>Trial ends {when(s.trialDaysLeft)}</Pill>}
            {open && s.confidence === "low" && <Pill title="Based on one bill, or an uneven rhythm. Check the date.">Estimate</Pill>}
            {wantCancel && <Pill tone="primary">To cancel</Pill>}
            {s.paused && <Pill title="Not counted in your totals while paused">Paused until {fmtDate(s.paused)}</Pill>}
            {s.lapsed && <Pill title="Not counted in your totals. Choose Keep if you still pay it.">No bill since {fmtDate(s.lapsed)}</Pill>}
            {s.zombie && <Pill tone="bad"><Ghost className="mr-1 size-3" aria-hidden />Charged after cancelling</Pill>}
          </p>
          <p className={cn("mt-0.5 text-[0.8rem] text-muted-foreground", !open && "truncate")}>{gone ? (s.zombie ? `${s.zombie.count} bill${s.zombie.count === 1 ? "" : "s"} since ${fmtDate(s.zombie.since)}: ${money(s.zombie.amount, s.currency)}` : "Cancelled, no longer counted.") : <>{s.paused ? "First charge after the pause " : ""}{when(s.daysUntil).replace(/^./, (c) => s.paused ? c : c.toUpperCase())} · {CADENCE_LABEL[s.cadence].toLowerCase()}{open && <> · {fmtDate(s.nextDate)}{s.railLabel ?? s.rail ? ` · ${s.railLabel ?? s.rail}` : ""} · cancel by {fmtDate(s.cutoffDate)} ({s.noticeDays}d notice{s.noticeAssumed ? ", assumed" : ""})</>}</>}</p>
        </div>
        <span className="hidden sm:block"><Spark points={s.series.map((p) => p.amount)} up={hike} /></span>
        <p className="num text-right"><span className="block font-heading text-base font-semibold">{money(s.amount, s.currency)}</span><span className="block text-xs font-normal text-muted-foreground">{CADENCE_LABEL[s.cadence].toLowerCase()}</span></p>
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-180")} />
      </button>
      {!gone && <div className={cn("flex-wrap gap-2 px-1 pb-3", open ? "flex" : "hidden")}> {/* kept mounted so the row shortcut keys still find them */}
        {hike && <button type="button" data-haptic="heavy" data-key-action="pushback" className={cn(act, "border-warn-line bg-warn-bg text-warn")} onClick={() => show("pushback")}><Undo2 className="size-3.5" aria-hidden />Push back</button>}
        <button type="button" data-haptic="heavy" data-key-action="cancel" aria-pressed={wantCancel} className={cn(act, wantCancel ? "border-transparent bg-selected text-background" : "border-line text-muted-foreground hover:bg-muted")} onClick={() => subActions.mark(s.key, wantCancel ? null : "cancel")}>Want to cancel</button>
        {wantCancel && <button type="button" className={cn(act, "border-line hover:bg-muted")} onClick={() => show("cancel")}><Scissors className="size-3.5" aria-hidden />Cancel kit</button>}
      </div>}
      {open && <div className="space-y-3 px-1 pt-1 pb-4"><p className="text-sm text-muted-foreground">{money(s.monthly, s.currency)} a month, {money(s.yearly, s.currency)} a year.</p>
      <MarkButtons s={s} />
      {!gone && <UsageControl s={s} />}
      {!gone && <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <label className="inline-flex items-center gap-1.5">Shared by<select aria-label={`People sharing ${s.name}`} className={`${fieldClass} !h-9 !w-auto`} value={s.people ?? 1} onChange={(e) => subActions.setShare(s.key, Number(e.target.value))}><option value={1}>Just me</option>{Array.from({ length: 19 }, (_, i) => i + 2).map((n) => <option key={n} value={n}>{n} people</option>)}</select></label>
        {s.myMonthly !== undefined && <span>Your part: <strong className="num text-foreground">{money(s.myMonthly, s.currency)}</strong> a month. Totals still count the full charge.</span>}</p>}
      {!gone && <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <label className="inline-flex items-center gap-1.5">Paused until<input type="date" min={today()} aria-label={`Pause ${s.name} until`} className={`${fieldClass} !h-9 !w-auto`} value={resume || s.paused || ""} onChange={(e) => setResume(e.target.value)} /></label>
        {resume > today() && resume !== s.paused && <button type="button" className="min-h-9 cursor-pointer font-medium text-primary underline" onClick={() => { subActions.pause(s.key, resume); setResume(""); }}>Pause</button>}
        {s.paused ? <button type="button" className="min-h-9 cursor-pointer font-medium text-primary underline" onClick={() => subActions.pause(s.key, null)}>Resume now</button> : <span>If you paused it with the provider. Overbill does not contact them.</span>}</p>}
      {hike && s.hike && !gone && <p className="text-sm">Rate went from <strong className="num">{money(s.hike.prior, s.currency)}</strong> to <strong className="num">{money(s.hike.current, s.currency)}</strong> on {fmtDate(s.hike.startDate)}. The higher rate has cost <strong className="num">{money(s.hike.excess, s.currency)}</strong> over {s.hike.cycles} bill{s.hike.cycles === 1 ? "" : "s"} so far.</p>}
      {!gone && <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">Last day to cancel: <strong className="text-foreground">{fmtDate(s.cutoffDate)}</strong>
        <label className="inline-flex items-center gap-1.5">notice days<input type="number" min={0} max={365} inputMode="numeric" aria-label={`Notice days for ${s.name}`} className={`${fieldClass} !h-9 !w-16`} value={s.noticeDays} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) subActions.setNotice(s.key, n); }} /></label>
        {s.noticeAssumed && <span>(assumed {DEFAULT_NOTICE[s.cadence]} for {CADENCE_LABEL[s.cadence].toLowerCase()} plans: check your terms)</span>}</p>}
      {!gone && wantCancel && (() => { const k = cancelStake(s, today()); return k ? <StakeNote stake={k} /> : null; })()}
      {s.zombie && <p className="rounded-lg bg-bad-bg px-3 py-2 text-sm text-bad">You marked this cancelled on {fmtDate(s.zombie.since)}, but {s.zombie.count} bill{s.zombie.count === 1 ? " is" : "s are"} dated after that ({money(s.zombie.amount, s.currency)}). Ask for a refund, or check the cancellation went through.</p>}
      {s.sinceFirstPct !== null && s.sinceFirstPct >= 1 && !gone && <p className="text-sm text-muted-foreground">Up {s.sinceFirstPct}% since the first bill saved ({money(s.series[0].amount, s.currency)}).</p>}
      {s.note && <p className="text-sm text-muted-foreground">{s.note}</p>}
      <div className="flex flex-wrap items-center gap-x-4">
        {s.invoiceId && <Link className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline" href={`/invoices/${s.invoiceId}`}>Open latest bill</Link>}
        {s.cancelUrl && <a className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline" href={s.cancelUrl} target="_blank" rel="noopener noreferrer">Cancellation page</a>}
        {s.source === "manual" && <button type="button" className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-destructive hover:underline" onClick={() => subActions.remove(s.key.slice(2))}>Remove</button>}
      </div>
      {panel === "pushback" && hike && s.hike && <div className="rounded-xl bg-muted p-4"><Ladder s={s} sender={sender} asOf={today()} /></div>}
      {panel === "cancel" && <div className="rounded-xl bg-muted p-4"><PlaybookView context={cancelContext(s, sender)} /></div>}
      <Disclosure title="Where it is billed" subtitle="Apple, Google, PayPal, bank or card: each has its own way to cancel and to get money back">
        <RailPanel s={s} />
      </Disclosure>
      {!gone && !panel && <Disclosure title="Negotiate or cancel" subtitle="Letter, call script and cancellation steps. Nothing is sent">
        <PlaybookView context={hike && s.hike ? pushbackContext(s, sender) : { kind: "review", category: cat(s), vendorName: s.name, currency: s.currency, sender, detail: `I pay ${money(s.amount, s.currency)} ${CADENCE_LABEL[s.cadence].toLowerCase()}, about ${money(s.yearly, s.currency)} a year.` }} />
      </Disclosure>}
      </div>}
    </li>
  );
}

/** Price rises with the exact old and new rate, when it started and what it has cost since. */
function PriceRises({ subs, sender }: { subs: Sub[]; sender: string }) {
  const rises = subs.filter(isHike).sort((a, b) => b.hike!.excess - a.hike!.excess);
  const [open, setOpen] = useState<string | null>(null);
  if (!rises.length) return <Card className="mb-4"><SectionHeader title="Price rises" description="Exact old and new rate, when it started, and what it has cost since." /><p className="px-5 py-4 text-sm text-muted-foreground">No plan has gone up. Two or more bills per plan are needed.</p></Card>;
  const cur = rises[0].currency;
  const total = rises.filter((s) => s.currency === cur).reduce((a, s) => a + s.hike!.excess, 0);
  return (
    <Card className="mb-4">
      <SectionHeader title="Price rises" description={`Excess paid so far across ${rises.length} plan${rises.length === 1 ? "" : "s"}: ${money(total, cur)}.`} />
      <ul className="divide-y divide-line">{rises.map((s) => { const h = s.hike!; return (
        <li key={s.key} className="space-y-1 px-5 py-4 text-sm">
          <p className="flex flex-wrap items-center gap-2"><strong>{s.name}</strong><Pill tone="warn">+{h.pct}%</Pill>{s.rail && <Pill>{s.rail}</Pill>}</p>
          <p className="num">{money(h.prior, s.currency)} → {money(h.current, s.currency)} from {fmtDate(h.startDate)}</p>
          <p className="text-muted-foreground">{h.cycles} bill{h.cycles === 1 ? "" : "s"} at the higher rate: <strong className="num text-foreground">{money(h.excess, s.currency)}</strong> excess paid, {money(h.current - h.prior, s.currency)} more every {CADENCE_LABEL[s.cadence].toLowerCase().replace(/ly$/, "")}.</p>
          <button type="button" data-haptic="heavy" aria-expanded={open === s.key} onClick={() => setOpen(open === s.key ? null : s.key)} className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-sm font-medium text-primary hover:underline"><Undo2 className="size-3.5" aria-hidden />Push back</button>
          {open === s.key && <div className="rounded-xl bg-muted p-4"><Ladder s={s} sender={sender} asOf={today()} /></div>}
        </li>); })}</ul>
    </Card>
  );
}

function AddForm() {
  const state = useAppState();
  const blank = { name: "", amount: "", currency: state.settings.currency as string, rail: "" as Rail | "", notice: "", cadence: "monthly" as Cadence, nextDate: today(), trialEnds: "", cancelUrl: "", note: "" };
  const [v, setV] = useState(blank);
  const [msg, setMsg] = useState("");
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  function save(e: React.FormEvent) {
    e.preventDefault();
    const amount = Number(v.amount.replace(",", "."));
    const cur = v.currency.trim().toUpperCase();
    if (!v.name.trim()) return setMsg("Enter a name.");
    if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e7) return setMsg("Enter the price as a plain amount, such as 9.99.");
    if (!isCurrency(cur)) return setMsg("Enter a currency code such as EUR.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.nextDate)) return setMsg("Enter the next charge date.");
    if (v.cancelUrl && !/^https:\/\//.test(v.cancelUrl.trim())) return setMsg("The cancellation link must start with https://.");
    subActions.add({ name: v.name.trim(), amount, currency: cur, cadence: v.cadence, nextDate: v.nextDate, ...(v.trialEnds ? { trialEnds: v.trialEnds } : {}), ...(v.cancelUrl ? { cancelUrl: v.cancelUrl.trim() } : {}), ...(v.rail ? { rail: v.rail } : {}), ...(v.notice !== "" && Number.isFinite(Number(v.notice)) ? { noticeDays: Math.max(0, Math.min(365, Math.round(Number(v.notice)))) } : {}), ...(v.note.trim() ? { note: v.note.trim() } : {}) });
    setV(blank); setMsg("Added.");
  }
  return (
    <Card>
      <SectionHeader title="Add a subscription" description="For streaming, gym, apps and anything that does not come as a bill here. Add a free-trial end date to get a warning before it charges." />
      <form onSubmit={save} className="grid gap-4 p-5 sm:grid-cols-2" noValidate>
        <Field label="Name" htmlFor="sb-name"><input id="sb-name" list="sb-services" autoComplete="off" className={fieldClass} maxLength={80} value={v.name} onChange={set("name")} /><datalist id="sb-services">{SERVICE_NAMES.map((n) => <option key={n} value={n} />)}</datalist></Field>
        <Field label="Price each time" htmlFor="sb-amt"><input id="sb-amt" inputMode="decimal" className={fieldClass} value={v.amount} onChange={set("amount")} /></Field>
        <Field label="Currency" htmlFor="sb-cur"><input id="sb-cur" className={fieldClass} maxLength={3} value={v.currency} onChange={set("currency")} /></Field>
        <Field label="How often" htmlFor="sb-cad"><select id="sb-cad" className={fieldClass} value={v.cadence} onChange={set("cadence")}>{(Object.keys(CADENCE_LABEL) as Cadence[]).map((c) => <option key={c} value={c}>{CADENCE_LABEL[c]}</option>)}</select></Field>
        <Field label="Next charge" htmlFor="sb-next"><input id="sb-next" type="date" className={fieldClass} value={v.nextDate} onChange={set("nextDate")} /></Field>
        <Field label="Paid by (optional)" htmlFor="sb-rail"><select id="sb-rail" className={fieldClass} value={v.rail} onChange={set("rail")}><option value="">Not sure</option>{RAILS.map((r) => <option key={r}>{r}</option>)}</select></Field>
        <Field label="Notice days to cancel (optional)" htmlFor="sb-notice"><input id="sb-notice" type="number" min={0} max={365} className={fieldClass} value={v.notice} onChange={set("notice")} /></Field>
        <Field label="Free trial ends (optional)" htmlFor="sb-trial"><input id="sb-trial" type="date" className={fieldClass} value={v.trialEnds} onChange={set("trialEnds")} /></Field>
        <Field label="Cancellation link (optional)" htmlFor="sb-url"><input id="sb-url" className={fieldClass} placeholder="https://" value={v.cancelUrl} onChange={set("cancelUrl")} /></Field>
        <Field label="Note (optional)" htmlFor="sb-note"><input id="sb-note" className={fieldClass} maxLength={200} value={v.note} onChange={set("note")} /></Field>
        <div className="flex items-center gap-3 sm:col-span-2"><Button type="submit" variant="primary"><Plus aria-hidden className="size-4" />Add subscription</Button><span role="status" className="text-sm text-muted-foreground">{msg}</span></div>
      </form>
    </Card>
  );
}

function Calendar({ subs, day, currency, year, month }: { subs: Sub[]; day: string; currency: string; year: number; month: number }) {
  const [sel, setSel] = useState<string | null>(null);
  const mine = useMemo(() => subs.filter((s) => s.currency === currency), [subs, currency]);
  const items = useMemo(() => renewalsInMonth(mine, year, month), [mine, year, month]);
  const cutoffs = useMemo(() => cutoffsInMonth(mine, year, month), [mine, year, month]);
  const rows = useMemo(() => upcomingRenewals(mine, day, 60), [mine, day]);
  const total = rows.reduce((a, r) => a + r.sub.amount, 0);
  const byDate = new Map<string, typeof rows>();
  for (const r of rows) byDate.set(r.date, [...(byDate.get(r.date) ?? []), r]);
  return (
    <>
      <Card className="mb-4"><div className="p-4 sm:p-5"><MonthGrid year={year} month={month} today={day} items={items} cutoffs={cutoffs} currency={currency} selected={sel} onSelect={setSel} /></div></Card>
      <Card>
        <Disclosure title="List view" subtitle={rows.length ? `${rows.length} charge${rows.length === 1 ? "" : "s"} in the next 60 days, ${money(total, currency)}` : "Nothing renews in the next 60 days"} className="px-2">
          <ol className="divide-y divide-line">{[...byDate].map(([date, list]) => (
            <li key={date} className="flex gap-4 px-3 py-3">
              <div className="w-24 shrink-0 text-sm"><p className="font-semibold">{fmtDate(date)}</p><p className="text-xs text-muted-foreground">{when(Math.round((Date.parse(date) - Date.parse(day)) / 86_400_000))}</p></div>
              <ul className="min-w-0 flex-1 space-y-1">{list.map((r, i) => <li key={i} className="flex justify-between gap-3 text-sm"><span className="truncate">{r.sub.name}{r.sub.trialEnds === date && " (trial ends)"}</span><span className="num font-medium">{money(r.sub.amount, r.sub.currency)}</span></li>)}</ul>
            </li>
          ))}</ol>
        </Disclosure>
      </Card>
    </>
  );
}

export function SubsHub() {
  const state = useAppState();
  const store = useSubStore();
  const day = today();
  const [tab, setTab] = useState<Tab>("all");
  const subs = useMemo(() => allSubs(state.invoices, state.vendors, store, day), [state.invoices, state.vendors, store, day]);
  const currencies = useMemo(() => [...new Set(subs.map((s) => s.currency))], [subs]);
  const [pick, setPick] = useState("");
  const [page, setPage] = useState(0);
  const [allHikes, setAllHikes] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [catPick, setCatPick] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ key: string; n: number } | null>(null);
  const [copied, setCopied] = useState("");
  const [ym, setYm] = useState(() => ({ y: Number(day.slice(0, 4)), m: Number(day.slice(5, 7)) - 1 }));
  const moveMonth = (d: -1 | 1) => setYm(({ y, m }) => { const n = y * 12 + m + d; return { y: Math.floor(n / 12), m: n % 12 }; });
  // The currency most plans are in, unless the person picked another.
  const currency = pick && currencies.includes(pick) ? pick : [...currencies].sort((a, b) => subs.filter((s) => s.currency === b).length - subs.filter((s) => s.currency === a).length)[0] ?? state.settings.currency;
  const sum = useMemo(() => summarize(subs, currency), [subs, currency]);
  const chargeAlerts = useMemo(() => postCancelCharges(state, subs.filter((x) => x.currency === currency), store.since, day).filter((a) => !a.expired), [state, subs, currency, day, store.since]);
  const dealAlerts = useMemo(() => openDealAlerts(state, day), [state, day]);
  const shown = useMemo(() => subs.filter((s) => s.currency === currency), [subs, currency]);
  const test: Record<Filter, (x: Sub) => boolean> = {
    all: () => true, hikes: isHike, lowvalue: isLowValue, soon: (x) => x.mark !== "cancelled" && !x.lapsed && x.daysUntil >= 0 && x.daysUntil <= 14,
    cancel: (x) => x.mark === "cancel", zombie: (x) => !!x.zombie,
  };
  // Counts follow the category pick, so a filter chip's number is always the number of rows it would show.
  const scoped = useMemo(() => (catPick ? shown.filter((x) => x.category === catPick) : shown), [shown, catPick]);
  const listed = scoped.filter(test[filter]);
  const strip = filter === "hikes" || filter === "cancel" ? actionStrip(filter, listed) : null;
  function openHike(s: Sub) {
    const hikes = shown.filter(test.hikes);
    setTab("all"); setFilter("hikes"); setCatPick(null);
    setPage(Math.max(0, Math.floor(hikes.findIndex((x) => x.key === s.key) / PAGE)));
    setFocus((f) => ({ key: s.key, n: (f?.n ?? 0) + 1 }));
  }
  async function copyStrip() { if (!strip?.text) return; try { await copySensitive(privacyModeOn() ? redactForShare(strip.text, state) : strip.text); setCopied("Copied. It clears from the clipboard in a minute."); } catch { setCopied("Could not copy here. Use Export CSV instead."); } }
  const pages = Math.max(1, Math.ceil(listed.length / PAGE));
  const safePage = Math.min(page, pages - 1);
  const fmt = (n: number) => money(n, currency);
  const monthItems = useMemo(() => renewalsInMonth(shown, ym.y, ym.m), [shown, ym]);
  const monthTotal = monthItems.reduce((a, r) => a + r.sub.amount, 0);

  // The ring shows what is still to come this month (or the whole month when looking at another one).
  const viewingNow = ym.y === Number(day.slice(0, 4)) && ym.m === Number(day.slice(5, 7)) - 1;
  const remainingNow = monthItems.filter((r) => !viewingNow || r.date >= day).reduce((a, r) => a + r.sub.amount, 0);
  const allRenewed = viewingNow && monthTotal > 0 && remainingNow === 0; // show what was paid rather than a headline of zero
  const ring = { remaining: allRenewed ? monthTotal : remainingNow, fraction: monthTotal > 0 ? remainingNow / monthTotal : 0, label: allRenewed ? "All renewed" : viewingNow ? "Still to renew" : "Renewing", sub: monthItems.length ? `${allRenewed ? "" : `of ${fmt(monthTotal)} `}in ${new Set(monthItems.map((r) => r.sub.key)).size} plan${new Set(monthItems.map((r) => r.sub.key)).size === 1 ? "" : "s"}` : "Nothing renews this month" };
  const envTotal = sum.byCategory.reduce((a, r) => a + r.monthly, 0);
  const envPct = percentSplit(sum.byCategory.map((r) => r.monthly));

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}>
      <PageHeader title="Subscriptions"
        actions={subs.length ? <Button onClick={() => downloadBlob(subsCsv(subs), "overbill-subscriptions.csv")}><Download aria-hidden className="size-4" />Export CSV</Button> : undefined} />
      {currencies.length > 1 && <label className="mb-3 flex items-center gap-2 text-sm font-medium">Currency<select className={`${fieldClass} !w-auto`} value={currency} onChange={(e) => setPick(e.target.value)}>{currencies.map((c) => <option key={c}>{c}</option>)}</select></label>}
      {(sum.zombies.length + sum.trials.length + sum.hikes.length + dealAlerts.length + chargeAlerts.length) > 0 ? (
        <Fold title="Needs attention" hint={<span className="num font-semibold text-foreground">{sum.hikes.length > 0 ? `${fmt(sum.hikeYearly)} / year in rises` : sum.zombies.length + sum.trials.length + dealAlerts.length + chargeAlerts.length}</span>}>
        <div className="space-y-3 p-3">
        <AirlockPanel subs={shown} asOf={day} sender={senderName(state.user)} />
        {(sum.trials.length > 0 || sum.hikes.length > 0 || sum.zombies.length > 0) && (
          <Card className="mb-4">
            <ul className="divide-y divide-line text-sm">
              {sum.zombies.map((s) => <li key={`z${s.key}`} className="flex items-center gap-2 px-5 py-3"><Ghost className="size-4 shrink-0 text-bad" aria-hidden /><span><strong>{s.name}</strong> was charged {money(s.zombie!.amount, s.currency)} after you marked it cancelled. Ask for a refund.</span></li>)}
              {dealAlerts.map((a) => <li key={`d${a.deal.id}`} className="flex items-start gap-2 px-4 py-3 sm:px-5"><PriceHike className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden /><span><strong>{a.deal.vendorName}</strong> did not apply what it promised: {money(Number(a.shortfall), a.deal.currency)} still missing. <button type="button" className="inline-flex min-h-11 cursor-pointer items-center font-medium text-primary hover:underline" onClick={() => setTab("deals")}>Open</button></span></li>)}
              {chargeAlerts.map((a) => <li key={`c${a.invoiceId}`} className="flex items-start gap-2 px-4 py-3 sm:px-5"><BellRing className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden /><span><strong>{a.name}</strong> billed {money(Number(a.amount), a.currency)} on {fmtDate(a.date)}, after you cancelled on {fmtDate(a.cancelledOn)}. Dispute it within about {a.daysLeft} day{a.daysLeft === 1 ? "" : "s"}. {a.chargeback}</span></li>)}
              {sum.trials.map((s) => <li key={`t${s.key}`} className="flex items-center gap-2 px-5 py-3"><BellRing className="size-4 shrink-0 text-warn" aria-hidden /><span><strong>{s.name}</strong> free trial ends {when(s.trialDaysLeft!)}. Cancel before then to avoid {money(s.amount, s.currency)}.</span></li>)}
              {sum.hikes.slice(0, allHikes ? 3 : 1).map((s) => { const d = hikeDelta(s); return <li key={`h${s.key}`}><button type="button" data-haptic="heavy" onClick={() => openHike(s)} aria-label={`Open ${s.name}: price rise and push-back letter`} className="flex w-full cursor-pointer items-center gap-2 px-4 py-2 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11"><PriceHike className="size-3.5 shrink-0 text-warn" aria-hidden /><span className="flex-1"><strong>{s.name}</strong> went up {d.pct}% to {money(s.amount, s.currency)}, {money(d.perYear, s.currency)} more a year.</span><span className="shrink-0 text-xs font-medium text-primary">Push back</span></button></li>; })}
              {sum.hikes.length > 1 && <li><button type="button" onClick={() => setAllHikes(!allHikes)} aria-expanded={allHikes} className="flex min-h-11 w-full cursor-pointer items-center px-5 text-left text-xs font-medium text-primary hover:bg-muted/60">{allHikes ? "Show fewer price rises" : `Show ${Math.min(3, sum.hikes.length) - 1} more price rise${Math.min(3, sum.hikes.length) === 2 ? "" : "s"}`}</button></li>}
            </ul>
          </Card>
        )}
        </div>
        </Fold>
      ) : <AirlockPanel subs={shown} asOf={day} sender={senderName(state.user)} />}
      {subs.length > 0 && <>
      <section aria-label="This month" className="mb-4 rounded-3xl bg-card px-4 py-2.5 shadow-[var(--shadow-sm)]">
        <MonthPill year={ym.y} month={ym.m} onMove={moveMonth} />
        <div className="mt-2">
          <RingHero fraction={ring.fraction} label={ring.label} value={ring.remaining} sub={ring.sub} currency={currency} ideaLabel="See price watch" addLabel="Add a subscription" onIdea={() => setTab("price")} onAdd={() => setTab("add")} />
        </div>
        <p className="num mt-2 text-center text-sm text-muted-foreground"><strong className="text-foreground">{fmt(sum.yearly)}</strong> a year</p>
      </section>
      {sum.next && <p className="mb-4 rounded-2xl bg-card px-4 py-3 text-sm shadow-[var(--shadow-sm)]"><span className="text-muted-foreground">Next charge: </span><strong>{sum.next.name}</strong>, <span className="num">{money(sum.next.amount, currency)}</span> {when(sum.next.daysUntil)} ({fmtDate(sum.next.nextDate)})</p>}
      </>}
      <div className="mb-4"><PillTabs id="subs" label="Subscription views" value={tab} onChange={setTab} items={[{ value: "all", label: "Subscriptions", count: shown.length, icon: Repeat }, { value: "calendar", label: "Calendar", icon: CalendarDays }, { value: "price", label: "Price watch", icon: PriceHike }, { value: "deals", label: "Deals", count: dealAlerts.length || undefined, icon: Handshake }]} /></div>
      <SlideView value={tab} order={TAB_ORDER}>
      {tab === "all" && (shown.length === 0
        ? <EmptyState icon={CalendarClock} title="No subscriptions yet" action={<Button variant="primary" onClick={() => setTab("add")}><Plus aria-hidden className="size-4" />Add one</Button>}>Bills you save here are scanned for repeating charges. You can also add streaming, gym or app plans by hand.</EmptyState>
        : <>
          {sum.byCategory.length > 0 && <Fold title="Spending by type" hint={<span className="num text-muted-foreground">{sum.byCategory.length} kind{sum.byCategory.length === 1 ? "" : "s"}</span>}><section aria-label="Spending by type" className="p-3">
            <div className="grid grid-cols-3 gap-2 sm:gap-3">{sum.byCategory.slice(0, 6).map((r, i) => <EnvelopeTile key={r.category} category={r.category} monthly={r.monthly} total={envTotal} pct={envPct[i]} tone={TONES[i % TONES.length]} currency={currency} active={catPick === r.category} onPick={() => { setCatPick(catPick === r.category ? null : r.category); setPage(0); }} />)}</div>
          </section></Fold>}
          <h2 className="mb-2 flex items-baseline justify-between gap-3 text-base font-semibold">Your subscriptions<span className="num text-sm font-normal text-muted-foreground">{listed.length} of {shown.length}</span></h2>
          <div role="group" aria-label="Filter subscriptions" className="mb-3 flex flex-wrap gap-2">
            {([["all", "All", scoped.length], ["hikes", "Price went up", scoped.filter(test.hikes).length], ["soon", "Charging soon", scoped.filter(test.soon).length], ["cancel", "I want to cancel", scoped.filter(test.cancel).length], ["zombie", "Charged after I cancelled", scoped.filter(test.zombie).length]] as [Filter, string, number][]).filter(([k, , n]) => n > 0 || k === "all" || k === filter).map(([k, label, n]) => (
              <button key={k} type="button" data-haptic="light" aria-pressed={filter === k} onClick={() => { setFilter(k); setPage(0); }} className={cn("inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-sm font-medium pointer-coarse:min-h-11", filter === k ? "border-transparent bg-selected text-background" : "border-line text-muted-foreground hover:bg-muted")}>{filter === k && <Check className="size-3.5" aria-hidden />}{label}<span className="num text-xs opacity-70">{n}</span></button>
            ))}
            {catPick && <button type="button" onClick={() => { setCatPick(null); setPage(0); }} className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border border-primary px-3 text-sm font-medium text-primary pointer-coarse:min-h-11" aria-label={`Clear ${catLabel(catPick)} filter`}>{catLabel(catPick)} ×</button>}
          </div>
          {catPick && <p className="mb-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground" role="status">Showing only {catLabel(catPick)}: {scoped.length} plan{scoped.length === 1 ? "" : "s"}.<button type="button" className="cursor-pointer font-medium text-primary hover:underline" onClick={() => { setCatPick(null); setPage(0); }}>Show all kinds</button></p>}
          {strip && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted px-4 py-2.5 text-sm" role="region" aria-label={filter === "hikes" ? "Price hikes summary" : "Plans to cancel summary"}>
              <p><strong className="num">{strip.count === 0 ? "None" : strip.headline}</strong></p>
              {strip.count > 0 && <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={copyStrip}><Copy aria-hidden className="size-3.5" />{filter === "hikes" ? "Copy letter points" : "Copy cancellation steps"}</Button>
                <Button size="sm" onClick={() => downloadBlob(privacyModeOn() ? redactForShare(subsCsv(listed), state) : subsCsv(listed), `overbill-${filter === "hikes" ? "price-hikes" : "to-cancel"}.csv`)}><Download aria-hidden className="size-3.5" />Export CSV</Button>
              </div>}
              {copied && <p role="status" className="basis-full text-xs text-muted-foreground">{copied}</p>}
            </div>
          )}
          <Card className="mb-4">
            {listed.length === 0 && <p className="px-5 py-4 text-sm text-muted-foreground">Nothing matches this filter.</p>}
            <ul className="divide-y divide-line">{listed.slice(safePage * PAGE, safePage * PAGE + PAGE).map((s) => <SubRow key={s.key} s={s} sender={senderName(state.user)} focus={focus?.key === s.key ? focus.n : undefined} />)}</ul>
            {pages > 1 && <nav aria-label="Subscription pages" className="flex items-center justify-between border-t border-line px-4 py-2">
              <button type="button" disabled={safePage === 0} onClick={() => setPage(safePage - 1)} className="inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-medium hover:bg-muted disabled:opacity-40"><ChevronLeft className="size-4" aria-hidden />Previous</button>
              <span className="text-sm text-muted-foreground" aria-live="polite">Page {safePage + 1} of {pages}</span>
              <button type="button" disabled={safePage >= pages - 1} onClick={() => setPage(safePage + 1)} className="inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-medium hover:bg-muted disabled:opacity-40">Next<ChevronRight className="size-4" aria-hidden /></button>
            </nav>}
          </Card>
          <Fold title="Potential savings" hint={<span className="num font-semibold text-foreground">{fmt(sum.recoverableYearly)} / year</span>}>
            <ul className="divide-y divide-line text-sm">
              <li className="flex items-start justify-between gap-4 px-5 py-3"><span>Plans you want to cancel</span><span className="num font-semibold">{fmt(sum.toCancelYearly)} / year</span></li>
              <li className="flex items-start justify-between gap-4 px-5 py-3"><span>Price rises to push back on<span className="block text-muted-foreground">{sum.hikes.length} plan{sum.hikes.length === 1 ? "" : "s"}</span></span><span className="num font-semibold">{fmt(sum.hikeYearly)} / year</span></li>
              <li className="flex items-start justify-between gap-4 px-5 py-3"><span>Already saved by cancelling</span><span className="num font-semibold text-primary">{fmt(sum.savedYearly)} / year</span></li>
            </ul>
          </Fold>
          <Fold title="More tips"><div className="p-3"><InsightsCards subs={shown} asOf={day} /></div></Fold>
        </>)}
      {tab === "calendar" && <Calendar key={`${ym.y}-${ym.m}`} subs={subs} day={day} currency={currency} year={ym.y} month={ym.m} />}
      {tab === "price" && <><PriceRises subs={shown} sender={senderName(state.user)} /><WatchView bare hideCreep /><div className="mt-4"><DebitWatch /></div></>}
      {tab === "deals" && <><DealGuard /><SovereigntyCard /></>}
      {tab === "add" && <AddForm />}
      </SlideView>
    </motion.div>
  );
}
