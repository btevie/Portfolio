"use client";
import { closeDrift, closeSnapshot } from "@/lib/ledger/snapshot";
import { celebrate } from "@/lib/celebrate";
import { useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Circle, Download, ShieldCheck, TriangleAlert } from "lucide-react";
import { useAudited } from "@/lib/data/hooks";
import { actions } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { closeChecklist, isPeriod, periodOf, shiftPeriod } from "@/lib/ap/period-close";
import { pendingEvaluations } from "@/lib/ap/evaluations";
import { verifyWorkpaper, workpaperCsv } from "@/lib/ap/workpaper";
import { privacyModeOn, redactForShare } from "@/security/share-redact";
import { downloadBlob } from "@/lib/download";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { dayOf } from "@/lib/calendar-date";
import { Button, Card, PageHeader, Pill, SectionHeader, fieldClass } from "@/components/ui";

const KIND_LABEL = { rule_eval: "Rule check", quant_eval: "Timing & payee check", override: "Manual override", baseline: "Payment baseline", coding: "Coding", signoff: "Sign-off", export: "Export" } as const;

/** Month-end close: what is still open, auto-coding, sign-off, and the tamper-evident workpaper behind it. */
export function PeriodClose() {
  const { state, audits } = useAudited();
  const [period, setPeriod] = useState(() => shiftPeriod(periodOf(today()), 0));
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  const [mask, setMask] = useState(privacyModeOn);
  const [filter, setFilter] = useState<"all" | keyof typeof KIND_LABEL>("all");
  const valid = isPeriod(period);
  const list = useMemo(() => (valid ? closeChecklist(state, audits, period, today()) : null), [state, audits, period, valid]);
  const log = useMemo(() => state.ap?.workpaper ?? [], [state.ap?.workpaper]);
  const broken = useMemo(() => verifyWorkpaper(log), [log]);
  const signoff = valid ? state.ap?.signoffs?.[period] : undefined;
  const drift = useMemo(() => (signoff?.snapshot ? closeDrift(signoff.snapshot, closeSnapshot(state, period)) : []), [signoff, state, period]);
  const shown = useMemo(() => [...log].reverse().filter((e) => filter === "all" || e.kind === filter).slice(0, 200), [log, filter]);
  const cash = state.ap?.cash;

  function recordEvaluations() {
    const e = pendingEvaluations(state, audits, valid ? period : null, today(), { cash: cash ? { available: cash.available, buffer: cash.buffer } : undefined });
    actions.logWorkpaper(e);
    setMsg(e.length ? `Recorded ${e.length} evaluation${e.length === 1 ? "" : "s"} in the workpaper.` : "Nothing changed since the last record.");
  }
  function autoCode() {
    const n = actions.autoCodeBills(valid ? period : undefined);
    setMsg(n ? `Coded ${n} bill${n === 1 ? "" : "s"} from vendor history. Change any of them and Overbill will learn from it.` : "Every bill in this month already has a bucket.");
  }
  function sign() {
    if (!list) return;
    recordEvaluations();
    actions.signOffPeriod(period, list.openItems, note);
    setNote(""); setMsg(`Month ${period} signed off${list.openItems ? ` with ${list.openItems} item${list.openItems === 1 ? "" : "s"} still open` : ""}.`);
    if (!list.openItems && list.billsInPeriod) celebrate({ kind: "step", message: `${period} closed with nothing open` });
  }
  const exportLog = () => downloadBlob(mask ? redactForShare(workpaperCsv(log), state) : workpaperCsv(log), `overbill-workpaper-${today()}${mask ? "-masked" : ""}.csv`);
  const bills = valid ? state.invoices.filter((i) => !i.isCredit && i.date.startsWith(period)) : [];

  return (
    <div className="mx-auto max-w-3xl space-y-4 lg:max-w-4xl">
      <PageHeader title="Month-end close" description="What is still open before you call the month done, and the record of what was checked." />
      <p className="text-sm text-muted-foreground">Bills that have not arrived yet, accounting exports and the change log are on <Link href="/books" className="font-medium text-primary hover:underline">Books and controls</Link>.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" aria-label="Previous month" onClick={() => valid && setPeriod(shiftPeriod(period, -1))}>←</Button>
        <input aria-label="Month (YYYY-MM)" className={cn(fieldClass, "h-10 w-32 text-center")} value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="2026-11" inputMode="numeric" maxLength={7} />
        <Button size="sm" aria-label="Next month" onClick={() => valid && setPeriod(shiftPeriod(period, 1))}>→</Button>
        {signoff && <Pill tone="ok"><ShieldCheck className="size-3" aria-hidden />Signed off {fmtDate(dayOf(signoff.at))}{signoff.openItems ? `, ${signoff.openItems} open` : ""}</Pill>}
      </div>
      {drift.length > 0 && <div role="status" className="rounded-lg bg-muted px-3 py-2 text-sm text-warn"><p className="font-semibold">Changed since sign-off</p><ul className="num">{drift.map((d) => <li key={d}>{d}</li>)}</ul></div>}
      {!valid && <p role="alert" className="text-sm text-bad">Enter a month as YYYY-MM, for example 2026-11.</p>}
      {msg && <p role="status" className="rounded-lg bg-muted px-3 py-2 text-sm">{msg}</p>}

      {list && (
        <Card data-testid="close-checklist">
          <SectionHeader title={`Checklist for ${period}`} description="Worked out from your data each time you open this page. Nothing is assumed closed." action={<span className="num text-sm text-muted-foreground">{list.billsInPeriod} bill{list.billsInPeriod === 1 ? "" : "s"}</span>} />
          <p className="num px-4 pb-2 text-sm font-semibold sm:px-6">{list.items.filter((i) => i.done).length} of {list.items.length} checks clear</p>
          <ul className="divide-y divide-border/60">
            {list.items.map((it) => (
              <li key={it.id} className="px-4 py-3 sm:px-6">
                <div className="flex items-start gap-3">
                  {it.done ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-ok" aria-label="Done" /> : <Circle className="mt-0.5 size-5 shrink-0 text-warn" aria-label="Open" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{it.title} <span className="num font-normal text-muted-foreground">{it.done ? "none" : it.count}</span></p>
                    <p className="text-xs text-muted-foreground">{it.hint}</p>
                    {it.rows.length > 0 && <ul className="mt-2 space-y-1">{it.rows.slice(0, 6).map((r) => <li key={r.id} className="text-sm"><Link href={r.href} className="font-medium text-primary hover:underline">{r.label}</Link> <span className="text-xs text-muted-foreground">{r.detail}</span></li>)}{it.rows.length > 6 && <li className="text-xs text-muted-foreground">and {it.rows.length - 6} more</li>}</ul>}
                  </div>
                  {it.id === "uncoded" && !it.done && <Button size="sm" onClick={autoCode}>Auto-code</Button>}
                </div>
              </li>
            ))}
          </ul>
          <div className="space-y-3 border-t border-border/60 px-4 py-4 sm:px-6">
            {!list.ready && <p className="flex items-start gap-2 text-sm text-warn"><TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{list.openItems} item{list.openItems === 1 ? " is" : "s are"} still open. You can sign off anyway; the count is recorded.</p>}
            <label className="block text-xs">Note for the record (optional)<input className={cn(fieldClass, "mt-1")} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></label>
            <div className="flex flex-wrap gap-2"><Button variant="primary" onClick={sign}>{signoff ? "Sign off again" : "Sign off this month"}</Button><Button onClick={recordEvaluations}>Record checks in workpaper</Button></div>
            {bills.length === 0 && <p className="text-xs text-muted-foreground">No bills are dated in this month.{list.openItems > 0 ? " The open items above carry over from earlier months." : ""}</p>}
          </div>
        </Card>
      )}

      <Card data-testid="workpaper">
        <SectionHeader title="Audit workpaper" description="Every check recorded, manual change, sign-off and file you export, oldest to newest. Each line commits to the one before, so an edited or removed line shows. It proves nothing about who made an entry." action={<Button size="sm" onClick={exportLog} disabled={!log.length}><Download className="size-3.5" aria-hidden />CSV</Button>} />
        <div className="space-y-3 px-4 py-4 sm:px-6">
          <p role="status" className={cn("text-sm font-medium", broken >= 0 ? "text-bad" : "text-ok")}>{log.length === 0 ? "No entries yet." : broken >= 0 ? `The log does not verify: entry ${log[broken].seq} (${fmtDate(log[broken].at.slice(0, 10))}) was changed, removed or reordered.` : `${log.length} entr${log.length === 1 ? "y" : "ies"}, chain verified.`}</p>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={mask} onChange={(e) => setMask(e.target.checked)} />Hide account numbers, emails, phone numbers and names in the CSV</label>
          {log.length > 0 && <label className="block text-xs">Show<select className={cn(fieldClass, "mt-1 h-9 w-48")} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}><option value="all">Everything</option>{(Object.keys(KIND_LABEL) as (keyof typeof KIND_LABEL)[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></label>}
          <ol className="divide-y divide-border/60 text-sm">
            {shown.map((e) => (
              <li key={e.seq} className="py-2">
                <div className="flex flex-wrap items-center gap-2"><Pill>{KIND_LABEL[e.kind]}</Pill><span className="text-xs text-muted-foreground">{new Date(e.at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span><span className="num text-xs text-muted-foreground">#{e.seq}</span></div>
                <p className="mt-1">{e.summary}</p>
              </li>
            ))}
          </ol>
          {log.length > shown.length && filter === "all" && <p className="text-xs text-muted-foreground">Showing the latest {shown.length} of {log.length}. The CSV has everything.</p>}
        </div>
      </Card>
    </div>
  );
}
