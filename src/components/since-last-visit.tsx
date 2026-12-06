"use client";
import Link from "next/link";
import { useMemo, useSyncExternalStore } from "react";
import { formatMoney } from "@/lib/audit/money";
import { inSandbox } from "@/lib/data/profiles";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { buildDigest, takeVisit } from "@/lib/digest";
import { fmtDate } from "@/lib/format";

const never = () => () => {};
// Reading the storage getters can itself throw when the browser blocks storage, so they stay inside the try.
const readVisit = () => { try { return inSandbox() ? "" : takeVisit(today(), window.localStorage, window.sessionStorage) ?? ""; } catch { return ""; } };

/** Compact digest. Renders nothing when there is nothing to say. */
export function SinceLastVisit() {
  const state = useAppState();
  const since = useSyncExternalStore(never, readVisit, () => null);
  const d = useMemo(() => (since === null ? null : buildDigest(state, since || null, today())), [state, since]);
  if (!d || !(d.overdue.length + d.resolved.length + d.upcoming.length)) return null;
  const row = (label: string, count: number, detail: string, href: string) => count > 0 && (
    <li><Link href={href} className="flex min-h-11 items-center gap-3 py-1 hover:underline"><span className="num w-8 shrink-0 font-semibold">{count}</span><span className="min-w-0"><span className="block font-medium">{label}</span><span className="block truncate text-xs text-muted-foreground">{detail}</span></span></Link></li>
  );
  const o = d.overdue[0], r = d.resolved[0], u = d.upcoming[0];
  return (
    <section aria-labelledby="since-h" data-testid="since-last-visit" className="bg-card px-4 py-3 text-sm">
      <h2 id="since-h" className="font-semibold">Since last visit</h2>
      <ul className="divide-y divide-line">
        {row(`Overdue follow-up${d.overdue.length === 1 ? "" : "s"}`, d.overdue.length, o ? `${o.vendorName}, since ${fmtDate(o.followUpDate!)}` : "", o ? `/disputes?case=${encodeURIComponent(o.id)}` : "/disputes")}
        {row("Recently resolved", d.resolved.length, r ? `${r.vendorName}: ${r.title}` : "", "/disputes")}
        {row("Due in the next 14 days", d.upcoming.length, u ? `${u.vendorName}, ${formatMoney(u.total, u.currency)} on ${fmtDate(u.dueDate)}` : "", "/invoices")}
      </ul>
    </section>
  );
}
