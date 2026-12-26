"use client";
import { useEffect } from "react";
import { useAudited } from "@/lib/data/hooks";
import { isOpen } from "@/lib/data/selectors";
import { caughtTotal } from "@/lib/engagement";
import { useCleanRuns } from "@/lib/prefs";
import { isSimulated } from "@/lib/evidence";
import { caseFigures } from "@/lib/recovery";
import { celebrate } from "@/lib/celebrate";
import { D, formatMoney } from "@/lib/audit/money";
import { fresh, isMoneyMilestone, reached, type MilestoneStats } from "@/lib/milestones";

const KEY = "overbill:milestones";

/** Fires a reward moment when the user's own progress crosses a milestone. First run on an existing account seeds silently, so nobody gets a burst of old news. */
export function MilestoneWatcher() {
  const { state: s, audits } = useAudited();
  const cleanRuns = useCleanRuns();
  const currency = s.settings.currency;
  const checked = s.invoices.filter((i) => i.source !== "demo" && !i.isCredit).length;
  const mine = s.recovery.filter((r) => r.source !== "demo");
  const disputed = mine.filter((r) => r.status !== "flagged" && r.status !== "dismissed").length;
  const recovered = mine.filter((r) => r.currency === currency).reduce((a, r) => a.plus(caseFigures(r).resolved), D(0)).toNumber();

  const own = { ...s, invoices: s.invoices.filter((i) => i.source !== "demo" && !isSimulated(i)), recovery: mine };
  const caught = Number(caughtTotal(own, audits, currency).toFixed(2));
  const decided = own.invoices.some((i) => audits[i.id]?.findings.some((f) => s.decisions[f.id] && s.decisions[f.id] !== "open"));
  const zeroOpen = decided && !own.invoices.some((i) => !i.isCredit && i.paymentStatus !== "paid" && audits[i.id]?.findings.some((f) => isOpen(s, f, audits)));

  useEffect(() => {
    let seen: string[] | null = null;
    try { const raw = localStorage.getItem(KEY); seen = raw ? (JSON.parse(raw) as string[]) : null; } catch { return; }
    const stats: MilestoneStats = { checked, disputed, recovered, currency, caught, zeroOpen, cleanRuns };
    const fmt = (n: number) => formatMoney(String(n), currency);
    try {
      if (seen === null) { localStorage.setItem(KEY, JSON.stringify(reached(stats).map((m) => m.id))); return; }
      const next = fresh(stats, seen, fmt);
      if (!next.length) return;
      localStorage.setItem(KEY, JSON.stringify([...seen, ...next.map((m) => m.id)]));
      const top = next.filter((m) => isMoneyMilestone(m.id)).pop() ?? next[next.length - 1];
      celebrate({ kind: isMoneyMilestone(top.id) ? "win" : "step", message: top.message }); // one calm note; the burst is kept for real money back
    } catch { /* storage blocked: skip the reward rather than repeat it */ }
  }, [checked, disputed, recovered, currency, caught, zeroOpen, cleanRuns]);
  return null;
}
