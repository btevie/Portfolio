"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Bot } from "lucide-react";
import { Button, Card, Disclosure, EmptyState, PageHeader, Pill, SectionHeader, Toggle } from "@/components/ui";
import { appendRun, loadJournal } from "@/lib/agents/journal";
import { countVerdicts, runAgents, billsToRun, type RunReport, type Verdict } from "@/lib/agents/supervisor";
import { metrics, toOtlp, type Span } from "@/lib/agents/trace";
import { useAppState } from "@/lib/data/store";
import { downloadBlob } from "@/lib/download";
import { verifyEntries, type TamperEntry } from "@/lib/tamper-log";

const VERDICT: Record<Verdict, { label: string; tone: "ok" | "warn" | "bad" | "primary" }> = {
  draft_ready: { label: "Draft ready", tone: "primary" },
  needs_you: { label: "Needs you", tone: "warn" },
  escalated: { label: "Escalated", tone: "bad" },
  clear: { label: "Clear", tone: "ok" },
};
const ORDER = Object.keys(VERDICT) as Verdict[];
const ms = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} ms`;

export function AgentRun() {
  const state = useAppState();
  const [report, setReport] = useState<RunReport | null>(null);
  const [progress, setProgress] = useState<string>("");
  const [chaos, setChaos] = useState(false);
  const [journal, setJournal] = useState<{ log: TamperEntry[]; brokenAt: number } | "unreadable" | null>(null);
  const [note, setNote] = useState("");

  const refreshJournal = async () => {
    const log = loadJournal();
    setJournal(log === "unreadable" ? log : { log, brokenAt: await verifyEntries(log) });
  };
  useEffect(() => {
    const t = setTimeout(() => void refreshJournal(), 0);
    return () => clearTimeout(t);
  }, []);

  const bills = billsToRun(state);
  const run = async () => {
    setReport(null); setNote(""); setProgress("Starting");
    try {
      const next = await runAgents(state, {
        chaos: chaos ? { seed: Date.now() % 100000, rate: 0.3 } : undefined,
        onProgress: (done, total) => setProgress(`${done} of ${total}`),
      });
      setReport(next);
      if (!(await appendRun(next.events)).saved) setNote("This run was not added to the log: the log is damaged or storage is full.");
      await refreshJournal();
    } catch {
      setNote("The run stopped before it finished. Nothing on your bills was changed.");
    } finally { setProgress(""); }
  };

  if (!bills.length) return <EmptyState icon={Bot} title="No bills to run yet">Add a bill first, then the agents can check it.</EmptyState>;
  const byId = new Map(state.invoices.map((i) => [i.id, i]));
  const counts = report && countVerdicts(report.results);
  const healed = report ? report.events.filter((e) => e.event.type === "attempt_failed").length : 0;

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader title="Agent run" description="A supervisor hands each bill to specialist checkers, retries the ones that fail and logs every step. Nothing is sent or paid." />
      <Card className="space-y-3 p-4">
        <Toggle id="chaos" checked={chaos} onChange={setChaos} label="Break things on purpose" description="Makes about 3 in 10 agent calls crash, hang or answer nonsense, to show how the run recovers." />
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" onClick={() => void run()} loading={!!progress}>Run {bills.length} {bills.length === 1 ? "bill" : "bills"}</Button>
          <span role="status" className="text-sm text-muted-foreground">{progress || note}</span>
        </div>
      </Card>

      {report && counts && (
        <>
          <Card className="space-y-3 p-4">
            <SectionHeader title="Results" description={healed ? `${healed} failed agent ${healed === 1 ? "call was" : "calls were"} caught during this run.` : "No agent call failed."} />
            <div className="flex flex-wrap gap-2">{ORDER.map((v) => <Pill key={v} tone={VERDICT[v].tone}>{counts[v]} {VERDICT[v].label.toLowerCase()}</Pill>)}</div>
            <ul className="divide-y divide-border">
              {[...report.results].sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict)).map((r) => {
                const inv = byId.get(r.invoiceId);
                return (
                  <li key={r.invoiceId} className="space-y-1 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link className="font-medium underline-offset-2 hover:underline" href={`/invoices/${r.invoiceId}`}>{inv ? `${inv.vendorName} ${inv.number}` : "Removed bill"}</Link>
                      <Pill tone={VERDICT[r.verdict].tone}>{VERDICT[r.verdict].label}</Pill>
                      {r.degraded && <Pill tone="warn">Backup checker used</Pill>}
                    </div>
                    {r.reasons.length > 0 && <p className="text-sm text-muted-foreground">{r.reasons[0]}{r.reasons.length > 1 ? ` (+${r.reasons.length - 1} more)` : ""}</p>}
                    {r.draft && <Disclosure title="Read the draft"><pre className="whitespace-pre-wrap break-words text-sm">{r.draft}</pre></Disclosure>}
                  </li>
                );
              })}
            </ul>
          </Card>
          <Observability report={report} />
        </>
      )}

      <Card className="space-y-3 p-4">
        <SectionHeader title="Run log" description="Each entry is sealed to the one before it, so an edit shows. Save the last seal somewhere else to prove the log was not rebuilt." />
        {journal === "unreadable" ? <Pill tone="bad">The log cannot be read</Pill> : journal && (journal.log.length ? (
          <>
            <Pill tone={journal.brokenAt === -1 ? "ok" : "bad"}>{journal.brokenAt === -1 ? `${journal.log.length} entries, chain intact` : `Changed at entry ${journal.brokenAt + 1}`}</Pill>
            <p className="break-all font-mono text-xs text-muted-foreground">Last seal: {journal.log[journal.log.length - 1].hash}</p>
            <Button onClick={() => downloadBlob(JSON.stringify(journal.log, null, 2), "overbill-agent-log.json", "application/json")}>Download log</Button>
          </>
        ) : <p className="text-sm text-muted-foreground">Nothing logged yet.</p>)}
      </Card>
    </div>
  );
}

function Observability({ report }: { report: RunReport }) {
  const total = Math.max(report.spans[0]?.end ?? 0, 0.001);
  const depth = new Map<string, number>();
  for (const s of report.spans) depth.set(s.id, s.parentId ? (depth.get(s.parentId) ?? 0) + 1 : 0);
  const SHOWN = 120;
  return (
    <Card className="space-y-3 p-4">
      <SectionHeader title="Under the hood" description="What each agent did and how long it took." />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-muted-foreground"><th className="py-1 pr-3">Agent</th><th className="pr-3">Calls</th><th className="pr-3">Failed</th><th className="pr-3">Backup</th><th className="pr-3">Typical</th><th>Slowest 5%</th></tr></thead>
          <tbody>{metrics(report.spans).map((m) => <tr key={m.agent} className="border-t border-border tabular-nums"><td className="py-1 pr-3">{m.agent}</td><td>{m.attempts}</td><td>{m.errors}</td><td>{m.fallbacks}</td><td>{ms(m.p50)}</td><td>{ms(m.p95)}</td></tr>)}</tbody>
        </table>
      </div>
      <Disclosure title="Timeline" subtitle={`${report.spans.length} steps in ${ms(total)}`} lazy>
        <ol className="space-y-0.5">{report.spans.slice(0, SHOWN).map((s) => <Bar key={s.id} span={s} total={total} depth={depth.get(s.id) ?? 0} />)}</ol>
        {report.spans.length > SHOWN && <p className="pt-2 text-sm text-muted-foreground">The download has all {report.spans.length} steps.</p>}
      </Disclosure>
      <Button onClick={() => downloadBlob(JSON.stringify(toOtlp(report.spans, report.id, report.startedAt), null, 2), "overbill-agent-trace.json", "application/json")}>Download trace (OpenTelemetry)</Button>
    </Card>
  );
}

function Bar({ span, total, depth }: { span: Span; total: number; depth: number }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 text-xs">
      <span className="truncate" style={{ paddingLeft: depth * 12 }} title={String(span.attrs.error ?? "")}>{span.agent} · {span.name}{span.status === "error" ? " (failed)" : ""}</span>
      <span className="relative h-2 rounded bg-muted">
        <span className={`absolute h-2 rounded ${span.status === "error" ? "bg-destructive" : "bg-primary"}`} style={{ left: `${Math.min(99, (span.start / total) * 100)}%`, width: `${Math.max(0.5, ((span.end - span.start) / total) * 100)}%` }} />
      </span>
    </li>
  );
}
