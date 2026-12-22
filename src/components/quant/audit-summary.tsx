"use client";
import { useEffect, useMemo, useState } from "react";
import { Disclosure, Pill } from "@/components/ui";
import type { PanelId } from "@/lib/audit/quant-config";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import type { AuditFinding, Invoice } from "@/lib/types";
import { auditBill } from "@/quant/orchestrator/client";
import { auditInput } from "@/quant/orchestrator/input";
import type { AuditItem, QuantAuditResult } from "@/quant/orchestrator/types";

const LIMIT_KEY = "overbill:approval-limit"; // typed in the Level 1 drawer
const readLimit = () => { try { return Number((localStorage.getItem(LIMIT_KEY) ?? "").replace(",", ".")) || 0; } catch { return 0; } };

/** The result for the bill on screen. Moving to another bill cancels the earlier run, and its answer is never shown. */
function useQuantAudit(inv: Invoice, open: AuditFinding[]) {
  const state = useAppState();
  // The page filters the findings into a new list on every render, so the input is keyed on which findings are open.
  const which = open.map((f) => f.id).join("|");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const input = useMemo(() => auditInput(state, inv, open, today(), { approvalLimit: readLimit() }), [state, inv, which]);
  const [done, setDone] = useState<{ input: typeof input; result: QuantAuditResult | null }>();
  useEffect(() => {
    const stop = new AbortController();
    auditBill(input, stop.signal).then(
      (result) => { if (!stop.signal.aborted) setDone({ input, result }); },
      () => { if (!stop.signal.aborted) setDone({ input, result: null }); },
    );
    return () => stop.abort();
  }, [input]);
  return done?.input === input ? done : null;
}

function Item({ item }: { item: AuditItem }) {
  return (
    <li className="space-y-1 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-2"><h4 className="min-w-0 text-sm font-semibold">{item.title}</h4>{item.status === "ok" && item.flag && <Pill tone="warn">Look closer</Pill>}</div>
      <p className="num text-sm break-words">{item.verdict}</p>
      {item.status === "ok" && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer py-1" data-haptic="light">Technical proof · Level {item.level}</summary>
          <pre className="num mt-1 max-h-64 overflow-auto rounded-lg bg-muted p-3 text-[11px] whitespace-pre-wrap break-all">{JSON.stringify(item.proof, null, 2)}</pre>
        </details>
      )}
    </li>
  );
}

function Results({ inv, open, panels }: { inv: Invoice; open: AuditFinding[]; panels: Record<PanelId, boolean> }) {
  const done = useQuantAudit(inv, open);
  if (!done) return <p role="status" className="text-sm text-muted-foreground">Checking this bill…</p>;
  if (!done.result) return <p role="alert" className="text-sm">These checks could not run. The drawers below still work.</p>;
  // Levels 1 to 8 can be switched off in Settings > Checks.
  const items = done.result.items.filter((i) => panels[`l${i.level}` as PanelId] !== false);
  const ran = items.filter((i) => i.status === "ok" || i.status === "error").sort((a, b) => Number(b.status === "ok" && b.flag) - Number(a.status === "ok" && a.flag));
  const waiting = items.filter((i) => i.status === "insufficient_data" || i.status === "degenerate_variance");
  return (
    <div data-testid="audit-summary" className="tabular-nums">
      <p className="pb-3 text-xs text-muted-foreground">Prompts to look closer, not proof of an error. They never create findings or change totals.</p>
      <ul className="divide-y divide-border">{ran.map((i) => <Item key={i.id} item={i} />)}</ul>
      {waiting.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer py-1 text-muted-foreground" data-haptic="light">{waiting.length} check{waiting.length === 1 ? "" : "s"} could not say anything yet</summary>
          <ul className="mt-1 divide-y divide-border">{waiting.map((i) => <Item key={i.id} item={i} />)}</ul>
        </details>
      )}
    </div>
  );
}

export function AuditSummary(props: { inv: Invoice; open: AuditFinding[]; panels: Record<PanelId, boolean> }) {
  return <Disclosure title="All checks in plain words" subtitle="One run of every level, with the figures behind each answer" className="ring-1 ring-border"><Results {...props} /></Disclosure>;
}
