"use client";
import { QueueTabs } from "@/components/queue-tabs";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { formatMoney } from "@/lib/audit/money";
import { HomeReminders } from "@/components/home-reminders";
import { useVendorStats } from "@/lib/data/hooks";
import { nextActions } from "@/lib/data/selectors";
import { todoGroup, type TodoGroup } from "@/lib/todo-groups";
import { URGENCY, whenText } from "@/components/dashboard";
import { SnoozeControl, SnoozedList } from "@/components/snooze";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { ContinueFromData } from "@/components/continue-on";

const GROUPS: { key: TodoGroup; title: string }[] = [
  { key: "overdue", title: "Overdue" },
  { key: "follow", title: "Disputes to follow up" },
  { key: "soon", title: "Due soon" },
  { key: "later", title: "Later" },
  { key: "paid", title: "Already paid" },
];

/** Everything that needs the person, in one list: bills to check, medical dates, disputes gone quiet. The pay run and recovery pages hold the detail. */
export function Todo() {
  const { state, audits } = useVendorStats();
  const actions = nextActions(state, audits);
  return (
    <>
      <PageHeader title="To do" />
      <QueueTabs current="/todo" />
      <p className="mb-4 text-sm text-muted-foreground">
        Everything waiting for you. Amounts are not confirmed.{" "}
        <Link href="/pay-run" className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">Bills to pay</Link>, <Link href="/disputes" className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">Disputes</Link>
      </p>
      <HomeReminders className="mb-4" />
      <SnoozedList />
      {actions.length === 0 ? (
        <Card><EmptyState icon={CheckCircle2} title="Nothing needs you right now" action={<ContinueFromData ctx={{ skip: ["/todo"] }} bare />}>Our checks are not a guarantee.</EmptyState></Card>
      ) : GROUPS.map((g) => {
        const rows = actions.filter((a) => todoGroup(a) === g.key);
        if (!rows.length) return null;
        return (
          <section key={g.key} aria-label={g.title} className="mb-5">
            <h2 className="mb-2 text-sm font-semibold">{g.title} <span className="font-normal text-muted-foreground">({rows.length})</span></h2>
            <Card className="divide-y divide-line p-0">
              {rows.map((a) => (
                <div key={a.id}>
                <Link href={a.href} className="grid min-h-14 grid-cols-[1fr_auto] items-center gap-3 px-4 py-3 hover:bg-muted/60">
                  <span className="min-w-0">
                    <span className="block break-words text-sm font-medium">{a.vendorName}</span>
                    <span className="block break-words text-xs text-muted-foreground">{a.reason}</span>
                    <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs ring-1 ${URGENCY[a.urgency].cls}`}>{whenText(a)}</span>
                  </span>
                  <span className="num text-right text-sm font-semibold">{a.amount ? formatMoney(a.amount.value, a.amount.currency) : "—"}</span>
                </Link>
                {/^(inv|case):/.test(a.id) && <SnoozeControl className="px-4 pb-2" itemKey={a.id} dueDate={a.kind === "invoice" ? state.invoices.find((i) => `inv:${i.id}` === a.id)?.dueDate : undefined} what={a.vendorName} />}
                </div>
              ))}
            </Card>
          </section>
        );
      })}
    </>
  );
}
