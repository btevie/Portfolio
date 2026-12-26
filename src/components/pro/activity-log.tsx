"use client";
import { useMemo, useState } from "react";
import { actions, useAppState } from "@/lib/data/store";
import { activityCsv, undoneSet, verifyActivity } from "@/lib/pro/event-log";
import { downloadBlob } from "@/lib/download";
import { fmtDate } from "@/lib/format";
import { dayOf } from "@/lib/calendar-date";
import { Button, Card, Pill, SectionHeader, fieldClass } from "@/components/ui";

const KIND: Record<string, string> = { edit: "Edit", triage: "Triage", decision: "Decision", rate: "Rate", dispute: "Dispute", credit: "Credit", retainer: "Retainer", import: "Import", payment: "Payment", close: "Close", undo: "Undo", other: "Other" };

/** The append-only change log: every edit, triage choice, rate and dispute change, with one-click undo for anything that is still as it was left. */
export function ActivityLog() {
  const { activity } = useAppState();
  const log = useMemo(() => activity ?? [], [activity]);
  const broken = useMemo(() => verifyActivity(log), [log]);
  const undone = useMemo(() => undoneSet(log), [log]);
  const [kind, setKind] = useState("all");
  const [msg, setMsg] = useState("");
  const shown = useMemo(() => [...log].reverse().filter((e) => kind === "all" || e.kind === kind).slice(0, 100), [log, kind]);
  return (
    <Card data-testid="activity-log">
      <SectionHeader title="Change log" description="Every change to your data, oldest lines never edited. Each line commits to the one before it, so an edited or removed line shows. Undo adds a new line instead of erasing one." />
      <div className="space-y-3 px-4 pb-4 sm:px-6">
        <p role="status" className={`text-sm font-medium ${broken >= 0 ? "text-bad" : "text-ok"}`}>{log.length === 0 ? "No changes recorded yet." : broken >= 0 ? `The log does not verify: line ${log[broken].seq} (${fmtDate(dayOf(log[broken].at))}) was changed or a line before it is missing.` : `${log.length} line${log.length === 1 ? "" : "s"}, chain verified.`}</p>
        {msg && <p role="status" className="rounded-lg bg-muted px-3 py-2 text-sm">{msg}</p>}
        {log.length > 0 && <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs">Show<select className={`${fieldClass} mt-1 h-9 w-40`} value={kind} onChange={(e) => setKind(e.target.value)}><option value="all">Everything</option>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <Button size="sm" onClick={() => downloadBlob(activityCsv(log), "overbill-change-log.csv", "text/csv")}>Download for your workpapers (CSV)</Button>
        </div>}
        <ol className="divide-y divide-border/60 text-sm">
          {shown.map((e) => (
            <li key={e.seq} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><Pill>{KIND[e.kind]}</Pill><span className="text-xs text-muted-foreground">{new Date(e.at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>{undone.has(e.seq) && <Pill tone="warn">undone</Pill>}</div><p className="mt-1 break-words">{e.label} <span className="text-xs text-muted-foreground">({e.changes.length} record{e.changes.length === 1 ? "" : "s"}{e.partial ? ", too many to undo" : ""})</span></p></div>
              {!e.partial && !undone.has(e.seq) && <Button size="sm" onClick={() => { const r = actions.undoActivity(e.seq); setMsg(r.ok ? `${e.undoes !== undefined ? "Redone" : "Undone"}: ${e.label}` : r.error); }}>{e.undoes !== undefined ? "Redo" : "Undo"}</Button>}
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}
