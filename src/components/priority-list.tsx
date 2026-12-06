"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useAudited } from "@/lib/data/hooks";
import { today } from "@/lib/data/selectors";
import { prioritise, type Lane } from "@/lib/payments/priority";
import { Disclosure, Pill } from "@/components/ui";

const LANE: Record<Lane, { label: string; tone: "bad" | "ok" | "warn" }> = { hold: { label: "Hold", tone: "bad" }, pay: { label: "Pay", tone: "ok" }, chase: { label: "Chase", tone: "warn" } };

export function PriorityList() {
  const { state, audits } = useAudited();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { const t = window.setTimeout(() => setNow(Date.now()), 0); return () => window.clearTimeout(t); }, []);
  const rows = useMemo(() => (now === null ? [] : prioritise(state, audits, today(), now)), [state, audits, now]);
  if (!rows.length) return null;
  return (
    <Disclosure className="mb-4" title="Priority order" subtitle="Ranked by due date, deadlines, size, late-fee history and findings">
      <ol className="divide-y divide-line text-sm">
        {rows.slice(0, 20).map((r, n) => (
          <li key={`${r.lane}-${r.id}`} className="flex items-start gap-3 py-2.5">
            <span className="num w-5 shrink-0 text-right text-xs text-muted-foreground">{n + 1}</span>
            <Pill tone={LANE[r.lane].tone}>{LANE[r.lane].label}</Pill>
            <span className="min-w-0 flex-1"><Link href={r.href} className="font-medium text-primary hover:underline">{r.label}</Link>{(r.urgent || r.highValue) && <span className="ml-2 text-xs font-semibold text-warn">{[r.urgent && "Urgent", r.highValue && "High value"].filter(Boolean).join(" · ")}</span>}<span className="block text-xs text-muted-foreground">{r.reasons.join(" · ")}</span></span>
            <span className="num text-xs text-muted-foreground" title="Urgency and risk points">{r.score}</span>
          </li>
        ))}
      </ol>
    </Disclosure>
  );
}
