"use client";
import { useState } from "react";
import { Activity } from "lucide-react";
import { clearLog, formatBytes, formatTiming, lastAudit, readLog, storageLevel, storageUsage, type KeyUsage, type LogEntry } from "@/lib/diagnostics";
import { SCHEMA_VERSION, storedSchema } from "@/lib/data/snapshot";
import { useAppState, usePersistStatus } from "@/lib/data/store";
import { vaultEnabled } from "@/lib/data/vault-session";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui";

interface Report { keys: KeyUsage[]; log: LogEntry[]; schema: number; locked: boolean; big: boolean; origin: string }

function collect(): Report {
  let keys: KeyUsage[] = [], big = false;
  try { keys = storageUsage(window.localStorage); big = window.localStorage.getItem("overbill:big") === "1"; } catch { /* storage blocked */ }
  return { keys, log: readLog().reverse(), schema: storedSchema(), locked: vaultEnabled(), big, origin: "" };
}

export function DiagnosticsPanel() {
  const state = useAppState();
  const status = usePersistStatus();
  const [report, setReport] = useState<Report | null>(null);
  const [copied, setCopied] = useState("");
  async function open() {
    setCopied(""); setReport(collect());
    try {
      const e = await navigator.storage?.estimate?.();
      if (e?.usage !== undefined) setReport((r) => r && { ...r, origin: `${formatBytes(e.usage!)} of ${formatBytes(e.quota ?? NaN)}` });
    } catch { /* not offered by this browser */ }
  }
  const total = report?.keys.reduce((a, k) => a + k.bytes, 0) ?? 0;
  const facts: [string, string][] = report ? [
    ["Data schema", `${report.schema} stored, ${SCHEMA_VERSION} supported`],
    ["Where data lives", report.locked ? "Encrypted (lock on)" : report.big ? "IndexedDB (large data)" : "localStorage"],
    ["localStorage used", `${formatBytes(total)} (${storageLevel(total).pct}% of about 10 MB)`],
    ["Last audit batch", formatTiming(lastAudit())],
    ["Whole site storage", report.origin || "Not reported"],
    ["Last save", status.saveFailed ? "Failed" : "OK"],
    ["Records skipped on load", String(status.dropped)],
    ["Invoices", String(state.invoices.length)],
    ["Vendors", String(state.vendors.length)],
    ["Open disputes", String(state.recovery.filter((r) => r.status !== "recovered" && r.status !== "dismissed").length)],
    ["All disputes", String(state.recovery.length)],
    ["Credit records", String(state.credits.length)],
    ["Finding decisions", String(Object.keys(state.decisions).length)],
  ] : [];
  async function copy() {
    if (!report) return;
    const text = [...facts.map(([k, v]) => `${k}: ${v}`), "", ...report.keys.map((k) => `${k.key}: ${formatBytes(k.bytes)}`), "", ...report.log.map((e) => `${e.at} ${e.kind} ${e.message}`)].join("\n");
    try { await navigator.clipboard.writeText(text); setCopied("Report copied."); } catch { setCopied("Could not copy."); }
  }
  return (
    <>
      <Button type="button" onClick={() => void open()}><Activity className="size-4" aria-hidden />Open diagnostics</Button>
      <Sheet open={report !== null} onOpenChange={(o) => { if (!o) setReport(null); }}>
        <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-md">
          <SheetHeader className="border-b p-5 pr-12"><SheetTitle>Diagnostics</SheetTitle><SheetDescription>Sizes and counts from this browser. No bill contents, and nothing is sent.</SheetDescription></SheetHeader>
          {report && (
            <div className="space-y-5 p-5 text-sm">
              {storageLevel(total).message && <p role="alert" className={storageLevel(total).level === "critical" ? "text-bad" : "text-warn"}>{storageLevel(total).message}</p>}
              <dl className="divide-y divide-border">{facts.map(([k, v]) => <div key={k} className="flex justify-between gap-3 py-1.5"><dt className="text-muted-foreground">{k}</dt><dd className="num text-right font-medium">{v}</dd></div>)}</dl>
              <section aria-label="Storage by key"><h3 className="mb-1 font-semibold">Storage by key</h3><ul>{report.keys.map((k) => <li key={k.key} className="flex justify-between gap-3 py-1"><code className="truncate text-xs">{k.key}</code><span className="num">{formatBytes(k.bytes)}</span></li>)}</ul></section>
              <section aria-label="Event log"><h3 className="mb-1 font-semibold">Errors in this tab</h3>
                {report.log.length === 0 ? <p className="text-muted-foreground">None recorded.</p> : <ul className="space-y-2">{report.log.map((e, i) => <li key={i} className="text-xs break-words"><span className="num text-muted-foreground">{new Date(e.at).toLocaleString()} · {e.kind}</span><br />{e.message}</li>)}</ul>}
              </section>
              <div className="flex flex-wrap gap-2"><Button type="button" onClick={() => void copy()}>Copy report</Button><Button type="button" onClick={() => void open()}>Refresh</Button><Button type="button" onClick={() => { clearLog(); void open(); }}>Clear log</Button></div>
              <p role="status" className="h-4 text-xs text-ok">{copied}</p>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
