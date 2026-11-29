"use client";
import { useEffect } from "react";
import { useAppState } from "@/lib/data/store";
import { caseFigures } from "@/lib/recovery";
import { celebrate } from "@/lib/celebrate";
import { formatMoney } from "@/lib/audit/money";
import { fresh, reached, type MilestoneStats } from "@/lib/milestones";

const KEY = "overbill:milestones";

/** Fires a reward moment when the user's own progress crosses a milestone. First run on an existing account seeds silently, so nobody gets a burst of old news. */
export function MilestoneWatcher() {
  const s = useAppState();
  const currency = s.settings.currency;
  const checked = s.invoices.filter((i) => i.source !== "demo" && !i.isCredit).length;
  const mine = s.recovery.filter((r) => r.source !== "demo");
  const disputed = mine.filter((r) => r.status !== "flagged" && r.status !== "dismissed").length;
  const recovered = mine.filter((r) => r.currency === currency).reduce((a, r) => a + Number(caseFigures(r).resolved.toFixed(2)), 0);

  useEffect(() => {
    let seen: string[] | null = null;
    try { const raw = localStorage.getItem(KEY); seen = raw ? (JSON.parse(raw) as string[]) : null; } catch { return; }
    const stats: MilestoneStats = { checked, disputed, recovered, currency };
    const fmt = (n: number) => formatMoney(String(n), currency);
    try {
      if (seen === null) { localStorage.setItem(KEY, JSON.stringify(reached(stats).map((m) => m.id))); return; }
      const next = fresh(stats, seen, fmt);
      if (!next.length) return;
      localStorage.setItem(KEY, JSON.stringify([...seen, ...next.map((m) => m.id)]));
      celebrate({ kind: "win", message: next[next.length - 1].message }); // one burst, for the biggest new milestone
    } catch { /* storage blocked: skip the reward rather than repeat it */ }
  }, [checked, disputed, recovered, currency]);
  return null;
}
