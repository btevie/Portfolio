"use client";
import { exportWarning } from "@/security/export-guard";
import { useMemo, useState, useSyncExternalStore } from "react";
import { History } from "lucide-react";
import { actions, useAppState } from "@/lib/data/store";
import { parseRolling, rollingRaw, ROLLING_BUDGET, ROLLING_MAX, subscribeRolling, type RollingSnapshot } from "@/lib/data/rolling-snapshots";
import { parseStoredState } from "@/lib/data/validate-state";
import { downloadBlob } from "@/lib/download";
import { exportCsv, exportJson, filterInvoices, type DisputeFilter, type ExportFilter } from "@/lib/filtered-export";
import { lineItemsCsv } from "@/lib/line-items-csv";
import { accountingCsv, type AccountingFormat } from "@/lib/accounting-export";
import { STATUS_LABEL } from "@/lib/format";
import { useRedact } from "@/lib/prefs";
import { notify } from "@/lib/toast";
import { Button, fieldClass, Modal } from "@/components/ui";
import { Group, Row } from "@/components/settings-parts";

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function RestoreSnapshots() {
  const raw = useSyncExternalStore(subscribeRolling, rollingRaw, () => "[]");
  const list = useMemo(() => parseRolling(raw), [raw]);
  const [pick, setPick] = useState<RollingSnapshot | null>(null);
  const count = (s: RollingSnapshot) => parseStoredState(s.raw)?.state.invoices.length;
  return (
    <Group title="Snapshots" description={`The last ${ROLLING_MAX} copies, taken before deleting, merging or replacing data. Not kept while the lock is on or for very large data (over about ${ROLLING_BUDGET / 1_000_000} MB). Erasing everything removes them.`}>
      {list.length === 0
        ? <p className="px-4 py-4 text-sm text-muted-foreground">No snapshots yet. One is taken before your next bulk or destructive change.</p>
        : list.map((s) => (
          <Row key={s.id} label={s.label} hint={`${when(s.at)}, ${count(s) ?? "?"} invoices`}>
            <Button size="sm" onClick={() => setPick(s)}><History className="size-4" aria-hidden />Restore snapshot</Button>
          </Row>
        ))}
      <Modal open={!!pick} onClose={() => setPick(null)} title="Restore this snapshot?">
        <p className="text-sm text-muted-foreground">Your current data is replaced. A snapshot of it is taken first, and you can undo.</p>
        <div className="flex justify-end gap-2"><Button onClick={() => setPick(null)}>Cancel</Button><Button variant="primary" onClick={() => { if (pick && !actions.restoreRolling(pick.id)) notify({ message: "That snapshot could not be read. Nothing was changed.", tone: "bad" }); setPick(null); }}>Restore</Button></div>
      </Modal>
    </Group>
  );
}

export function FilteredExport() {
  const s = useAppState();
  const privacy = useRedact();
  const [f, setF] = useState<ExportFilter>({ dispute: "all" });
  const [redact, setRedact] = useState<boolean | null>(null);
  const filter = { ...f, redact: redact ?? privacy };
  const count = filterInvoices(s, filter).invoices.length;
  const bad = !!(f.from && f.to && f.from > f.to);
  const run = (kind: "csv" | "json") => {
    const out = kind === "csv" ? exportCsv(s, filter) : exportJson(s, filter);
    downloadBlob(out.text, `overbill-filtered.${kind}`, kind === "csv" ? "text/csv" : "application/json");
    const w = exportWarning("filtered", out.text, s, { redacted: filter.redact, includeMedical: f.includeMedical });
    notify({ message: `Exported ${out.count} invoice${out.count === 1 ? "" : "s"} as ${kind.toUpperCase()}${w.warn ? `. Not masked: ${w.lines[0].replace(/^It contains /, "it holds ").replace(/\.$/, "")}. Keep the file private.` : ""}` });
  };
  const runLines = () => {
    const out = lineItemsCsv(s, filter);
    downloadBlob(out.text, "overbill-line-items.csv", "text/csv");
    notify({ message: `Exported ${out.rows} line${out.rows === 1 ? "" : "s"} from ${out.invoices} invoice${out.invoices === 1 ? "" : "s"}, with exact amounts in whole cents.` });
  };
  const [acct, setAcct] = useState({ account: "", taxCode: "" });
  const runAccounting = (format: AccountingFormat) => {
    const out = accountingCsv(s, filter, { format, account: acct.account.trim(), taxCode: acct.taxCode.trim() });
    downloadBlob(out.text, `overbill-${format === "xero" ? "xero" : "quickbooks"}-bills.csv`, "text/csv");
    notify({ message: `Exported ${out.rows} line${out.rows === 1 ? "" : "s"} from ${out.invoices} bill${out.invoices === 1 ? "" : "s"} for ${format === "xero" ? "Xero" : "QuickBooks"}.${out.skippedCredits ? ` ${out.skippedCredits} credit note${out.skippedCredits === 1 ? " was" : "s were"} left out.` : ""}${out.mixedTax && acct.taxCode.trim() ? " The bills have different tax rates, so the tax code was left blank." : ""} Check the import preview before you save.` });
  };
  const check = "flex min-h-11 cursor-pointer items-center gap-2 text-sm";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm font-medium">Vendor<select className={fieldClass} value={f.vendorId ?? ""} onChange={(e) => setF({ ...f, vendorId: e.target.value || undefined })}><option value="">All vendors</option>{s.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
      <label className="grid gap-1 text-sm font-medium">Dispute status<select className={fieldClass} value={f.dispute} onChange={(e) => setF({ ...f, dispute: e.target.value as DisputeFilter })}><option value="all">All invoices</option><option value="any">With a dispute</option><option value="none">Without a dispute</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label className="grid gap-1 text-sm font-medium">From<input type="date" className={fieldClass} value={f.from ?? ""} onChange={(e) => setF({ ...f, from: e.target.value || undefined })} /></label>
      <label className="grid gap-1 text-sm font-medium">To<input type="date" className={fieldClass} value={f.to ?? ""} onChange={(e) => setF({ ...f, to: e.target.value || undefined })} /></label>
      <label className={check}><input type="checkbox" className="size-5 accent-[var(--primary)]" checked={filter.redact} onChange={(e) => setRedact(e.target.checked)} />Mask personal details</label>
      <label className={check}><input type="checkbox" className="size-5 accent-[var(--primary)]" checked={!!f.includeMedical} onChange={(e) => setF({ ...f, includeMedical: e.target.checked })} />Include medical bills</label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <Button disabled={!count || bad} title={!count ? "Nothing to export yet" : bad ? "The start date is after the end date" : undefined} onClick={() => run("csv")}>Download CSV</Button>
        <Button disabled={!count || bad} title={!count ? "Nothing to export yet" : bad ? "The start date is after the end date" : undefined} onClick={() => run("json")}>Download JSON</Button>
        <Button disabled={!count || bad} title="One row per invoice line, amounts in whole cents too" onClick={runLines}>Download line items (CSV)</Button>
        <details className="w-full rounded-xl bg-muted/50 p-3 sm:col-span-2">
          <summary className="min-h-11 cursor-pointer content-center text-sm font-medium">For your accounting software (Xero, QuickBooks)</summary>
          <p className="mt-1 text-sm text-muted-foreground">Bills in the import layout of your accounting package. Type the expense account the lines are booked to: it comes from your own chart of accounts.</p>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-medium">Expense account<input className={fieldClass} value={acct.account} onChange={(e) => setAcct({ ...acct, account: e.target.value })} placeholder="e.g. 6000 or Office costs" /></label>
            <label className="grid gap-1 text-sm font-medium">Tax code <span className="font-normal text-muted-foreground">(optional)</span><input className={fieldClass} value={acct.taxCode} onChange={(e) => setAcct({ ...acct, taxCode: e.target.value })} placeholder="e.g. 20% (VAT on Expenses)" /></label>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button disabled={!count || bad || !acct.account.trim()} title={!acct.account.trim() ? "Type the expense account first" : undefined} onClick={() => runAccounting("xero")}>Download for Xero</Button>
            <Button disabled={!count || bad || !acct.account.trim()} title={!acct.account.trim() ? "Type the expense account first" : undefined} onClick={() => runAccounting("quickbooks")}>Download for QuickBooks</Button>
          </div>
        </details>
        <p role="status" className="text-sm text-muted-foreground">{bad ? "The start date is after the end date." : `${count} invoice${count === 1 ? "" : "s"} match.`}</p>
      </div>
    </div>
  );
}
