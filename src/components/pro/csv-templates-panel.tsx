"use client";
import { todayISO } from "@/lib/calendar-date";
import { useMemo, useState } from "react";
import { applyTemplate, deleteTemplate, guessColumns, loadTemplates, readCsv, saveTemplate, TXN_FIELDS, type CsvTemplate, type DateFormat, type TxnField } from "@/lib/pro/csv-templates";
import { newId } from "@/lib/ids";
import { Button, Card, SectionHeader, fieldClass } from "@/components/ui";

const MAX_BYTES = 5 * 1024 * 1024;

/** Column layouts for bank, card and vendor CSV exports, saved so the next file from the same place is read without asking. */
export function CsvTemplatesPanel() {
  const [saved, setSaved] = useState<CsvTemplate[]>(() => (typeof window === "undefined" ? [] : loadTemplates()));
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [cols, setCols] = useState<Partial<Record<TxnField, string>>>({});
  const [dateFormat, setDateFormat] = useState<DateFormat>("ymd");
  const [decimal, setDecimal] = useState<"." | ",">(".");
  const [currency, setCurrency] = useState("EUR");
  const [invert, setInvert] = useState(false);
  const [scope, setScope] = useState<"source" | "vendor">("source");
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  const parsed = useMemo(() => (file ? readCsv(file.text) : null), [file]);
  const draft: CsvTemplate = useMemo(() => ({ id: "draft", name: name.trim() || "Layout", scope: { kind: scope, key: key.trim() || "source" }, columns: cols, dateFormat, decimal, currency, ...(invert ? { invert } : {}), createdAt: todayISO() }), [name, scope, key, cols, dateFormat, decimal, currency, invert]);
  const preview = useMemo(() => (parsed && cols.date && cols.amount ? applyTemplate({ headers: parsed.headers, rows: parsed.rows.slice(0, 200) }, draft) : null), [parsed, cols, draft]);

  async function pick(f: File | undefined) {
    if (!f) return;
    if (f.size > MAX_BYTES) return setMsg("That file is larger than 5 MB.");
    const text = await f.text(), p = readCsv(text);
    if (!p.headers.length) return setMsg("That file has no header row.");
    const base = f.name.replace(/\.[^.]+$/, "").slice(0, 60);
    setFile({ name: f.name, text }); setCols(guessColumns(p.headers)); setName(base); setKey(base); setMsg("");
    const sample = p.rows[0]?.join(" ") ?? "";
    setDecimal(/\d,\d{2}(\D|$)/.test(sample) && !/\d\.\d{2}(\D|$)/.test(sample) ? "," : ".");
  }
  function save() {
    if (!cols.date || !cols.amount) return setMsg("Choose the date and amount columns first.");
    if (preview && "txns" in preview && preview.txns.length === 0) return setMsg("No row could be read with these settings, so the layout was not saved.");
    setSaved(saveTemplate({ ...draft, id: newId() }));
    setMsg(`Saved “${draft.name}”. Next time a file with these columns is added on the statement check, it is read this way.`);
  }
  return (
    <Card data-testid="csv-templates">
      <SectionHeader title="Saved CSV layouts" description="Tell Overbill once which column holds the date, amount, reference, vendor and currency, and how dates and numbers are written. Saved on this device, and used when you check a bank or card statement." />
      <div className="space-y-3 px-4 pb-4 sm:px-6">
        <label className="block text-xs">Choose a CSV export to map<input type="file" accept=".csv,.tsv,.txt" className={`${fieldClass} mt-1 h-auto py-2`} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} /></label>
        {parsed && <>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {TXN_FIELDS.map((f) => <label key={f.key} className="text-xs">{f.label}{f.required ? " *" : ""}<select className={`${fieldClass} mt-1 h-10`} value={cols[f.key] ?? ""} onChange={(e) => setCols((c) => { const n = { ...c }; if (e.target.value) n[f.key] = e.target.value; else delete n[f.key]; return n; })}><option value="">{f.required ? "Choose…" : "Not in this file"}</option>{parsed.headers.map((h, i) => <option key={`${h}-${i}`} value={h}>{h}</option>)}</select></label>)}
            <label className="text-xs">Dates are written<select className={`${fieldClass} mt-1 h-10`} value={dateFormat} onChange={(e) => setDateFormat(e.target.value as DateFormat)}><option value="ymd">2026-04-03 (year first)</option><option value="dmy">03-04-2026 (day first)</option><option value="mdy">04-03-2026 (month first)</option></select></label>
            <label className="text-xs">Decimals use<select className={`${fieldClass} mt-1 h-10`} value={decimal} onChange={(e) => setDecimal(e.target.value as "." | ",")}><option value=".">a point (1,234.56)</option><option value=",">a comma (1.234,56)</option></select></label>
            <label className="text-xs">Currency when there is no column<input className={`${fieldClass} mt-1 h-10`} value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} /></label>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={invert} onChange={(e) => setInvert(e.target.checked)} />Money going out is positive in this file</label>
            <label className="text-xs">Applies to<select className={`${fieldClass} mt-1 h-10`} value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}><option value="source">A bank or card</option><option value="vendor">One vendor</option></select></label>
            <label className="text-xs">{scope === "source" ? "Bank or card name" : "Vendor name"}<input className={`${fieldClass} mt-1 h-10`} value={key} maxLength={80} onChange={(e) => setKey(e.target.value)} /></label>
            <label className="text-xs">Layout name<input className={`${fieldClass} mt-1 h-10`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>
          </div>
          {preview && ("error" in preview ? <p role="alert" className="text-sm text-bad">{preview.error}</p> : (
            <div className="space-y-1 text-xs"><p role="status" className="font-medium">{preview.txns.length} row{preview.txns.length === 1 ? "" : "s"} read{preview.errors.length ? `, ${preview.errors.length} could not be (first: row ${preview.errors[0].row}, ${preview.errors[0].reason})` : ""}.</p>
              <div className="overflow-x-auto"><table className="num w-full min-w-96 text-left"><thead><tr><th className="py-1">Date</th><th>Amount</th><th>Vendor</th><th>Reference</th></tr></thead><tbody>{preview.txns.slice(0, 5).map((t, i) => <tr key={i} className="border-t border-border/60"><td className="py-1">{t.date}</td><td>{t.amount} {t.currency}</td><td className="max-w-40 truncate">{t.vendor}</td><td className="max-w-48 truncate">{t.reference}</td></tr>)}</tbody></table></div></div>
          ))}
          <Button variant="primary" onClick={save}>Save this layout</Button>
        </>}
        {msg && <p role="status" className="text-sm">{msg}</p>}
        {saved.length > 0 && <div><p className="text-xs font-medium">Saved layouts</p><ul className="divide-y divide-border/60 text-sm">{saved.map((t) => <li key={t.id} className="flex items-center justify-between gap-2 py-1.5"><span className="min-w-0 break-words">{t.name} <span className="text-xs text-muted-foreground">· {t.scope.kind === "vendor" ? "vendor" : "bank"} {t.scope.key}</span></span><Button size="sm" onClick={() => setSaved(deleteTemplate(t.id))}>Delete</Button></li>)}</ul></div>}
      </div>
    </Card>
  );
}
