"use client";
import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { actions } from "@/lib/data/store";
import { approvedKindLabel, matchApproved, parseApprovedCsv } from "@/lib/pro/approved";
import { fromMinor } from "@/lib/engine/minor";
import type { ApprovedKind, Invoice } from "@/lib/types";
import { Button, Disclosure, fieldClass } from "@/components/ui";

const KINDS: ApprovedKind[] = ["quote", "po", "timesheet", "rate_card", "receipt"];
const HINT: Record<ApprovedKind, string> = { quote: "item, quantity, rate", po: "item, quantity, rate", timesheet: "date, task, hours", rate_card: "item, rate", receipt: "item, quantity received" };

/** Attach a quote, purchase order, timesheet or rate card, and see billed units and prices against what was approved. */
export function ApprovedPanel({ inv }: { inv: Invoice }) {
  const [kind, setKind] = useState<ApprovedKind>("quote");
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [onlyMonth, setOnlyMonth] = useState(true);
  const [msg, setMsg] = useState("");
  const check = useMemo(() => matchApproved(inv), [inv]);
  const m = (minor: string) => formatMoney(fromMinor(BigInt(minor), inv.currency), inv.currency);

  async function file(f: File | undefined) { if (f && f.size <= 2_000_000) { setText(await f.text()); if (!name) setName(f.name.replace(/\.[^.]+$/, "")); } else if (f) setMsg("That file is larger than 2 MB."); }
  function attach() {
    const p = parseApprovedCsv(text, kind, onlyMonth && kind === "timesheet" ? { month: inv.date.slice(0, 7) } : {});
    if (p.error) return setMsg(p.error);
    const err = actions.attachApproved(inv.id, { kind, name: name || approvedKindLabel(kind), lines: p.lines });
    setMsg(err ?? `Attached ${p.lines.length} item${p.lines.length === 1 ? "" : "s"}${p.skipped ? ` (${p.skipped} row${p.skipped === 1 ? "" : "s"} left out)` : ""}. Findings update on their own.`);
    if (!err) setText("");
  }
  return (
    <Disclosure className="mb-4" title="Check against a quote, order, timesheet or delivery receipt" subtitle={inv.approved?.length ? `${inv.approved.length} attached` : "Catch billed hours and units nobody approved"}>
      <div className="space-y-3 text-sm">
        {(inv.approved ?? []).map((d) => <div key={d.id} className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2"><span className="min-w-0 break-words">{approvedKindLabel(d.kind)}: {d.name} <span className="text-xs text-muted-foreground">{d.lines.length} item{d.lines.length === 1 ? "" : "s"}</span></span><Button size="sm" onClick={() => actions.removeApproved(inv.id, d.id)}>Remove</Button></div>)}
        {check.rows.length > 0 && <div className="overflow-x-auto"><table className="num w-full min-w-96 text-left text-xs"><thead><tr><th className="py-1 font-medium">Item</th><th className="text-right font-medium">Billed / approved</th><th className="text-right font-medium">Price / approved</th><th className="text-right font-medium">Over</th></tr></thead><tbody>{check.rows.map((r) => <tr key={`${r.docId}-${r.lineId}`} className="border-t border-border/60"><td className="py-1 pr-2 break-words">{r.match}</td><td className="text-right">{r.billedQty} / {r.approvedQty ?? "—"}</td><td className="text-right">{r.billedUnit} / {r.approvedUnit ?? "—"}</td><td className="text-right">{[r.overQtyMinor !== "0" ? `units ${m(r.overQtyMinor)}` : "", r.overPriceMinor !== "0" ? `price ${m(r.overPriceMinor)}` : ""].filter(Boolean).join(", ") || "—"}</td></tr>)}</tbody></table></div>}
        {check.outOfScope.length > 0 && <p className="text-xs text-warn">Not covered by the approved items: {check.outOfScope.map((l) => l.description).join(", ")}</p>}
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs">What is it<select className={`${fieldClass} mt-1 h-10`} value={kind} onChange={(e) => setKind(e.target.value as ApprovedKind)}>{KINDS.map((k) => <option key={k} value={k}>{approvedKindLabel(k)[0].toUpperCase() + approvedKindLabel(k).slice(1)}</option>)}</select></label>
          <label className="text-xs">Name or number<input className={`${fieldClass} mt-1 h-10`} value={name} maxLength={120} placeholder="Q-2026-14" onChange={(e) => setName(e.target.value)} /></label>
        </div>
        <label className="block text-xs">Rows: {HINT[kind]}<textarea className={`${fieldClass} mt-1 h-24 py-2 font-mono`} value={text} maxLength={400_000} onChange={(e) => setText(e.target.value)} /></label>
        <div className="flex flex-wrap items-center gap-2"><input type="file" accept=".csv,.tsv,.txt" aria-label="Choose a CSV file" className="text-xs" onChange={(e) => { void file(e.target.files?.[0]); e.target.value = ""; }} />{kind === "timesheet" && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={onlyMonth} onChange={(e) => setOnlyMonth(e.target.checked)} />Only {inv.date.slice(0, 7)}</label>}<Button variant="primary" size="sm" onClick={attach} disabled={!text.trim()}>Attach</Button></div>
        {msg && <p role="status" className="text-xs">{msg}</p>}
        <p className="text-xs text-muted-foreground">The item&apos;s words must appear in the bill line. Read on this device and saved with the bill.</p>
      </div>
    </Disclosure>
  );
}
