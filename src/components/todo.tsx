"use client";
import { useState } from "react";
import Link from "next/link";
import { Menu } from "@base-ui/react/menu";
import { Check, CheckCircle2, ChevronLeft, ChevronRight, Clock3, ListFilter, ScanLine } from "lucide-react";
import { QueueTabs } from "@/components/queue-tabs";
import { formatMoney } from "@/lib/audit/money";
import { HomeReminders } from "@/components/home-reminders";
import { useVendorStats } from "@/lib/data/hooks";
import { nextActions, today, type NextAction } from "@/lib/data/selectors";
import { todoGroup, type TodoGroup } from "@/lib/todo-groups";
import { whenText } from "@/components/dashboard";
import { SnoozeControl, SnoozedList } from "@/components/snooze";
import { Card, EmptyState } from "@/components/ui";
import { ContinueFromData } from "@/components/continue-on";
import { cn } from "@/lib/cn";
import type { AppState } from "@/lib/types";

const GROUPS: { key: TodoGroup; title: string }[] = [
  { key: "overdue", title: "Overdue" },
  { key: "follow", title: "Disputes to follow up" },
  { key: "soon", title: "Due soon" },
  { key: "later", title: "Later" },
  { key: "paid", title: "Already paid" },
];

const PAGE = 10;
const TAG = "inline-flex rounded-md px-2 py-0.5 text-xs font-medium";
const barButton = "inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring";
const pageButton = "inline-flex size-11 cursor-pointer items-center justify-center rounded-xl border border-input outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-40";

/** Days from today to the day an item is waiting on. A quiet dispute has no date ahead of it, so it counts as late. */
const offset = (a: NextAction) => (a.kind !== "followup" ? a.days : a.dated && a.days !== null ? -a.days : -1);

type Day = "late" | "later" | number;
const onDay = (a: NextAction, day: Day) => {
  const o = offset(a);
  if (o === null) return day === "later";
  return day === "late" ? o < 0 : day === "later" ? o > 6 : o === day;
};

/** Late, the next seven days, and everything after. Tap one to see only that. */
function DayStrip({ all, day, onPick }: { all: NextAction[]; day: Day | null; onPick: (d: Day | null) => void }) {
  const start = new Date(`${today()}T00:00:00Z`);
  const days: { key: Day; top: string; bottom: string; label: string }[] = [
    { key: "late", top: "Late", bottom: "", label: "Late" },
    ...Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start.getTime() + i * 86_400_000);
      const part = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
      return { key: i, top: i === 0 ? "Today" : part({ weekday: "short" }), bottom: part({ day: "numeric" }), label: part({ weekday: "long", day: "numeric", month: "long" }) };
    }),
    { key: "later", top: "Later", bottom: "", label: "Later" },
  ];
  return (
    <div role="group" aria-label="Show by day" className="flex gap-1.5 overflow-x-auto px-4 py-3 sm:px-5">
      {days.map((d) => {
        const n = all.filter((a) => onDay(a, d.key)).length;
        const on = day === d.key;
        return (
          <button key={String(d.key)} type="button" disabled={!n} aria-pressed={on} aria-label={`${d.label}, ${n} waiting`} onClick={() => onPick(on ? null : d.key)}
            className={cn("flex h-16 min-w-14 flex-1 cursor-pointer flex-col items-center justify-center rounded-2xl text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
              on ? "bg-primary text-primary-foreground" : !n ? "text-muted-foreground" : d.key === "late" ? "bg-bad-bg text-bad" : "bg-muted text-foreground")}>
            <span className="font-medium">{d.top}</span>
            {d.bottom && <span className="num text-base font-semibold leading-tight">{d.bottom}</span>}
            {n > 0 && <span className="num leading-tight">{d.bottom ? "•" : n}</span>}
          </button>
        );
      })}
    </div>
  );
}

function FilterMenu({ groups, picked, onToggle }: { groups: typeof GROUPS; picked: TodoGroup[]; onToggle: (g: TodoGroup) => void }) {
  return (
    <Menu.Root>
      <Menu.Trigger className={cn(barButton, "border border-input hover:bg-muted/60")}><ListFilter className="size-4" aria-hidden />Filter{picked.length > 0 && <span className="num">({picked.length})</span>}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={6} align="start" className="z-50">
          <Menu.Popup className="min-w-60 divide-y divide-line rounded-xl border border-border bg-popover px-1 text-sm text-popover-foreground shadow-lg outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {groups.map((g) => (
              <Menu.CheckboxItem key={g.key} checked={picked.includes(g.key)} onCheckedChange={() => onToggle(g.key)} closeOnClick={false} className="flex min-h-12 cursor-pointer items-center gap-3 px-3 outline-none data-highlighted:bg-muted">
                <span className={cn("flex size-5 items-center justify-center rounded-md border", picked.includes(g.key) ? "border-primary bg-primary text-primary-foreground" : "border-input")}><Menu.CheckboxItemIndicator><Check className="size-3.5" aria-hidden /></Menu.CheckboxItemIndicator></span>
                {g.title}
              </Menu.CheckboxItem>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function Row({ a, state }: { a: NextAction; state: AppState }) {
  const group = todoGroup(a);
  const kind = a.id.startsWith("case:") ? "Dispute" : a.id.startsWith("med:") || a.reason.startsWith("Medical") ? "Medical" : "Bill";
  return (
    <li className="flex flex-wrap items-start">
      <Link href={a.href} className="block min-w-0 flex-1 py-3.5 pl-4 outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:pl-5">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="min-w-0 break-words text-[15px] font-semibold">{a.vendorName}</span>
          <span className={cn("flex items-center gap-1 text-xs", group === "overdue" ? "font-medium text-bad" : "text-muted-foreground")}><Clock3 className="size-3.5" aria-hidden />{whenText(a)}</span>
        </span>
        <span className="mt-0.5 line-clamp-2 break-words text-[13px] leading-snug text-muted-foreground">{a.reason}</span>
        <span className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className={cn(TAG, "bg-muted")}>{kind}</span>
          {a.amount && <span className="num ml-auto text-sm font-semibold">{formatMoney(a.amount.value, a.amount.currency)}</span>}
        </span>
      </Link>
      {/^(inv|case):/.test(a.id) ? <SnoozeControl className="contents" iconOnly itemKey={a.id} dueDate={a.kind === "invoice" ? state.invoices.find((i) => `inv:${i.id}` === a.id)?.dueDate : undefined} what={a.vendorName} /> : <span className="w-11" />}
    </li>
  );
}

/** Everything that needs the person, in one list: bills to check, medical dates, disputes gone quiet. The pay run and recovery pages hold the detail. */
export function Todo() {
  const { state, audits } = useVendorStats();
  const all = nextActions(state, audits);
  const [day, setDay] = useState<Day | null>(null);
  const [picked, setPicked] = useState<TodoGroup[]>([]);
  const [page, setPage] = useState(0);
  const shown = all.filter((a) => (day === null || onDay(a, day)) && (!picked.length || picked.includes(todoGroup(a))));
  const ordered = GROUPS.flatMap((g) => shown.filter((a) => todoGroup(a) === g.key));
  const pages = Math.max(1, Math.ceil(ordered.length / PAGE));
  const at = Math.min(page, pages - 1);
  const onPage = ordered.slice(at * PAGE, (at + 1) * PAGE);
  const filtered = day !== null || picked.length > 0;
  const clear = () => { setDay(null); setPicked([]); setPage(0); };
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <QueueTabs current="/todo" />
      <Card className="gap-0 p-0 sm:p-0">
        <header className="flex flex-wrap items-center gap-3 px-4 pt-4 sm:px-5">
          <h1 className="font-heading text-2xl font-semibold tracking-tight">To do</h1>
          {all.length > 0 && <span className={cn(TAG, "bg-muted")}><span className="num mr-1">{all.length}</span>{all.length === 1 ? "item" : "items"}</span>}
        </header>
        {all.length > 0 && <p className="px-4 pt-1 text-xs text-muted-foreground sm:px-5">Amounts are not confirmed.</p>}
        {all.length > 0 && <DayStrip all={all} day={day} onPick={(d) => { setDay(d); setPage(0); }} />}
        <div className="flex gap-2 border-b border-line px-4 py-3 sm:px-5">
          {all.length > 0 && <FilterMenu groups={GROUPS.filter((g) => all.some((a) => todoGroup(a) === g.key))} picked={picked} onToggle={(g) => { setPicked((p) => (p.includes(g) ? p.filter((x) => x !== g) : [...p, g])); setPage(0); }} />}
          <Link href="/invoices/new" className={cn(barButton, "bg-accent text-accent-foreground hover:brightness-95")}><ScanLine className="size-4" aria-hidden />Check a bill</Link>
        </div>
        {all.length === 0 ? (
          <EmptyState icon={CheckCircle2} title="Nothing needs you right now" action={<ContinueFromData ctx={{ skip: ["/todo"] }} bare />}>Our checks are not a guarantee.</EmptyState>
        ) : ordered.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">Nothing matches.</p>
        ) : GROUPS.map((g) => {
          const rows = onPage.filter((a) => todoGroup(a) === g.key);
          if (!rows.length) return null;
          return (
            <section key={g.key} aria-label={g.title}>
              <h2 className="px-4 pb-1 pt-4 text-base font-semibold sm:px-5">{g.title}</h2>
              <ul className="divide-y divide-line">{rows.map((a) => <Row key={a.id} a={a} state={state} />)}</ul>
            </section>
          );
        })}
        {filtered && <button type="button" onClick={clear} className="min-h-12 cursor-pointer border-t border-line text-sm font-semibold text-primary outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">Show all <span className="num">{all.length}</span></button>}
        {pages > 1 && (
          <nav aria-label="Pages" className="flex items-center justify-between border-t border-line px-4 py-3 sm:px-5">
            <button type="button" aria-label="Previous page" disabled={at === 0} onClick={() => setPage(at - 1)} className={pageButton}><ChevronLeft className="size-4" aria-hidden /></button>
            <p className="text-sm text-muted-foreground">Page <span className="num">{at + 1}</span> of <span className="num">{pages}</span></p>
            <button type="button" aria-label="Next page" disabled={at === pages - 1} onClick={() => setPage(at + 1)} className={pageButton}><ChevronRight className="size-4" aria-hidden /></button>
          </nav>
        )}
      </Card>
      <p className="flex justify-center gap-6 text-sm font-medium text-primary">
        <Link href="/pay-run" className="inline-flex min-h-11 items-center hover:underline">Bills to pay</Link>
        <Link href="/disputes" className="inline-flex min-h-11 items-center hover:underline">Disputes</Link>
      </p>
      <HomeReminders />
      <SnoozedList />
    </div>
  );
}
