"use client";
import { useState } from "react";
import { useAppState } from "@/lib/data/store";
import { journalCsv, quickbooksBillsCsv, xeroBillsCsv, type DateStyle } from "@/lib/pro/accounting-export";
import { downloadBlob } from "@/lib/download";
import { Button, Card, SectionHeader, fieldClass } from "@/components/ui";

/** Bills as Xero or QuickBooks import files, or as balanced journal rows. */
export function AccountingExport({ period, hasBills }: { period: string; hasBills: boolean }) {
  const state = useAppState();
  const [all, setAll] = useState(false);
  const [dateStyle, setDateStyle] = useState<DateStyle | "default">("default");
  const [payable, setPayable] = useState("Accounts payable");
  const [tax, setTax] = useState("Input tax");
  const [fallback, setFallback] = useState("Uncategorised expenses");
  const [msg, setMsg] = useState("");
  const buckets = [...new Set(Object.values(state.ap?.coding ?? {}).map((c) => c.bucket))];
  const [codes, setCodes] = useState<Record<string, string>>({});
  const opts = { ...(all || !/^\d{4}-\d{2}$/.test(period) ? {} : { period }), ...(dateStyle === "default" ? {} : { dateStyle }), accounts: codes, payableAccount: payable.trim() || undefined, inputTaxAccount: tax.trim() || undefined, defaultAccount: fallback.trim() || undefined };
  const run = (name: string, f: () => { csv: string; bills: number; unbalancedBy?: unknown[] }) => {
    const r = f();
    if (!r.bills) return setMsg("No bills of yours fall in that period. Sample data is never exported.");
    downloadBlob(r.csv, name, "text/csv");
    setMsg(`${r.bills} bill${r.bills === 1 ? "" : "s"} exported.${r.unbalancedBy?.length ? ` ${r.unbalancedBy.length} had lines that do not add up to the stated total: the difference is on its own row.` : ""}`);
  };
  return (
    <Card data-testid="accounting-export">
      <SectionHeader title="Export for your accounting software" description="Xero and QuickBooks Online bill imports, and double-entry journal rows. Amounts are exact; a bill that does not add up shows its difference on a labelled row." />
      <div className="space-y-3 px-4 pb-4 sm:px-6">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />All months (otherwise only {period})</label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs">Expense account when a bill is not coded<input className={`${fieldClass} mt-1`} value={fallback} maxLength={60} onChange={(e) => setFallback(e.target.value)} /></label>
          <label className="text-xs">Payables account<input className={`${fieldClass} mt-1`} value={payable} maxLength={60} onChange={(e) => setPayable(e.target.value)} /></label>
          <label className="text-xs">Input tax account<input className={`${fieldClass} mt-1`} value={tax} maxLength={60} onChange={(e) => setTax(e.target.value)} /></label>
        </div>
        {buckets.length > 0 && <fieldset className="space-y-2"><legend className="text-xs font-medium">Account code for each cost bucket you use</legend><div className="grid gap-2 sm:grid-cols-2">{buckets.map((b) => <label key={b} className="flex items-center gap-2 text-xs"><span className="w-32 shrink-0 truncate">{b}</span><input className={`${fieldClass} h-9`} value={codes[b] ?? ""} placeholder={b} maxLength={60} onChange={(e) => setCodes({ ...codes, [b]: e.target.value })} /></label>)}</div></fieldset>}
        <label className="block text-xs">Date style<select className={`${fieldClass} mt-1 h-9 w-56`} value={dateStyle} onChange={(e) => setDateStyle(e.target.value as typeof dateStyle)}><option value="default">Each tool&apos;s own (Xero d/m/y, QuickBooks m/d/y)</option><option value="iso">2026-11-03</option><option value="dmy">03/11/2026</option><option value="mdy">11/03/2026</option></select></label>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!hasBills} onClick={() => run("overbill-xero-bills.csv", () => xeroBillsCsv(state, opts))}>Xero bills (CSV)</Button>
          <Button disabled={!hasBills} onClick={() => run("overbill-quickbooks-bills.csv", () => quickbooksBillsCsv(state, opts))}>QuickBooks bills (CSV)</Button>
          <Button disabled={!hasBills} onClick={() => run("overbill-journal.csv", () => journalCsv(state, opts))}>Journal rows (CSV)</Button>
        </div>
        {!hasBills && <p className="text-xs text-muted-foreground">Add your own bills first: the sample data is not exported.</p>}
        {msg && <p role="status" className="text-sm">{msg}</p>}
        <p className="text-xs text-muted-foreground">Check one imported bill against the original before importing a whole file. Tax types and account codes must exist in your accounting software. For a printable summary with names and numbers hidden, use the year-end pack on the Data page.</p>
      </div>
    </Card>
  );
}
