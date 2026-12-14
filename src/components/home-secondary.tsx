"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { DebitWatch } from "@/components/debit-watch";
import { CashFlowView } from "@/components/cash-flow";
import { SavingsCard } from "@/components/savings-card";
import { PillTabs } from "@/components/ui";
import { SlideView } from "@/components/ui/slide-view";

type Tab = "spending" | "subs" | "cash" | "savings";

const Go = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className="inline-flex min-h-11 items-center text-sm font-medium text-primary">{children}</Link>;

/** Everything that is not a bill: spending, subscriptions, cashflow and buffers, savings. One quiet section under the bills. */
export function SecondaryViews({ spending, outlook }: { spending: ReactNode; outlook: ReactNode }) {
  const [tab, setTab] = useState<Tab>("spending");
  return (
    <section aria-labelledby="secondary-h" className="min-w-0" data-testid="secondary-views">
      <h2 id="secondary-h" className="mb-1 text-sm font-semibold text-muted-foreground">Around your bills</h2>
      <PillTabs id="home-secondary" label="Supporting views" value={tab} onChange={setTab} items={[{ value: "spending", label: "Spending" }, { value: "subs", label: "Subscriptions" }, { value: "cash", label: "Cashflow and buffer" }, { value: "savings", label: "Savings" }]} />
      <SlideView value={tab} order={["spending", "subs", "cash", "savings"] as const}>
      <div className="mt-4 grid min-w-0 gap-4">
        {tab === "spending" && <>{spending}{outlook}</>}
        {tab === "subs" && <><DebitWatch /><Go href="/subscriptions">Open subscriptions and price watch</Go></>}
        {tab === "cash" && <><CashFlowView /><Go href="/pay-run">Plan what to pay this week</Go></>}
        {tab === "savings" && <><SavingsCard /><Go href="/disputes">See disputes and money recovered</Go></>}
      </div>
      </SlideView>
    </section>
  );
}
