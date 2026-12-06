"use client";
import { AuditHealthCard } from "@/components/audit-health";
import { DashboardInsights } from "@/components/insights/dashboard-insights";
import { Disclosure } from "@/components/ui";

/** What used to crowd the home screen: audit health and the insight cards. Health and insights are folded until asked for. */
export function BillsExtras() {
  return (
    <div className="mt-6 mb-4 grid min-w-0 gap-3">
      <Disclosure title="Audit health and insights" subtitle="How well your checks are doing, renewal radar, pattern cards">
        <div className="grid min-w-0 gap-3 px-0 pt-1 pb-0 sm:gap-4 sm:px-5 sm:pb-4"><AuditHealthCard /><div className="divide-y divide-line overflow-hidden rounded-xl border border-line [&_section]:rounded-none [&_section]:bg-transparent"><DashboardInsights /></div></div>
      </Disclosure>
    </div>
  );
}
