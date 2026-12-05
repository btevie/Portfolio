"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAudited } from "@/lib/data/hooks";
import { today } from "@/lib/data/selectors";
import { prioritise, type Lane } from "@/lib/payments/priority";
import { Disclosure, Pill } from "@/components/ui";

const LANE: Record<Lane, { label: string; tone: "bad" | "ok" | "warn" }> = { hold: { label: "Hold", tone: "bad" }, pay: { label: "Pay", tone: "ok" }, chase: { label: "Chase", tone: "warn" } };

export function PriorityList() {
  const { state, audits } = useAudited();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { const t = window.setTimeout(() => setNow(Date.now()), 0); return () => window.clearTimeout(t); }, []);
  const rows = now === null ? [] : prioritise(state, audits, today(), now);
  if (!rows.length) return null;
  return (
    <Disclosure className="mb-4" title="Priority order" subtitle="Ranked by due date, late-fee history, findings and disputes">
      <ol className="divide-y divide-line text-sm">
        {rows.slice(0, 20).map((r) => (
          <li key={`${r.lane}-${r.id}`} className="flex items-start gap-3 py-2.5">
            <Pill tone={LANE[r.lane].tone}>{LANE[r.lane].label}</Pill>
            <span className="min-w-0 flex-1"><Link href={r.href} className="font-medium text-primary hover:underline">{r.label}</Link><span className="block text-xs text-muted-foreground">{r.reasons.join(" · ")}</span></span>
            <span className="num text-xs text-muted-foreground" title="Urgency and risk points">{r.score}</span>
          </li>
        ))}
      </ol>
    </Disclosure>
  );
}
