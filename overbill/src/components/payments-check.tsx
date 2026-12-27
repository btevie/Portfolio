"use client";

import { SelectMenu } from "@/components/ui/select-menu";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCan } from "@/lib/license-store";
import { UpgradeCard } from "@/components/upgrade";
import { ChevronLeft, CircleCheck, Landmark, TriangleAlert } from "lucide-react";
import { formatMoney } from "@/lib/audit/money";
import { actions, useAppState } from "@/lib/data/store";
import {
  applyCorrections, CONVENTION_LABEL, findDuplicatePayments, parseStatement, STRENGTH_LABEL,
  type DuplicatePayment, type ParsedStatement, type SignConvention,
} from "@/lib/payments/match";
import { guessColumns, headerNames, presetFor, rememberConvention, rememberedConvention, savePreset, type StatementColumns, type StatementPreset } from "@/lib/payments/presets";
import { findSplitSettlements } from "@/lib/payments/settle";
import { findSubscriptions } from "@/lib/payments/subscriptions";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Button, fieldClass, Pill } from "@/components/ui";
import { ContinueFromData } from "@/components/continue-on";
import { Textarea } from "@/components/ui/textarea";
import { loadTemplates, normalizeWithTemplate } from "@/lib/pro/csv-templates";
import { takeStatement } from "@/lib/ingest/statement-handoff";
import { expandBundle } from "@/lib/ingest/expand";
import { looksLikeMt940 } from "@/lib/ingest/bank-formats";
import { looksLikeOfx, looksLikeQif } from "@/lib/ingest/statements";
import { FileDropzone } from "@/components/ui/file-dropzone";

const MAX_BYTES = 5 * 1024 * 1024;
const TONE = { strong: "bad", medium: "warn", weak: "neutral" } as const;

const COLUMN_FIELDS = [["date", "Date", true], ["description", "Description", true], ["amount", "Amount", true], ["currency", "Currency", false], ["reference", "Reference", false]] as const;

/** Name the columns once per bank format; the same headers are then read that way automatically. */
function ColumnPreset({ text, preset, onSaved }: { text: string; preset?: StatementPreset; onSaved: () => void }) {
  const heads = headerNames(text);
  const [name, setName] = useState(preset?.name ?? "");
  const [cols, setCols] = useState<Partial<StatementColumns>>(() => preset?.columns ?? guessColumns(heads));
  if (heads.length < 3) return null;
  return (
    <details className="mt-4 rounded-xl bg-card p-4 ring-1 ring-border">
      <summary className="min-h-11 cursor-pointer text-sm font-medium">{preset ? `Columns: using your "${preset.name}" preset` : "Columns wrong? Save a preset for this bank"}</summary>
      <form className="grid gap-2 text-sm sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); if (cols.date && cols.description && cols.amount) { savePreset(text, { name: name.trim().slice(0, 40) || "My bank", columns: cols as StatementColumns }); onSaved(); } }}>
        <label className="grid gap-1">Preset name<input className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="My bank" /></label>
        {COLUMN_FIELDS.map(([k, label, required]) => <div key={k} className="grid gap-1"><span aria-hidden>{label} column{required ? " (required)" : ""}</span><SelectMenu label={`${label} column${required ? ", required" : ""}`} value={cols[k] ?? ""} onChange={(v) => setCols({ ...cols, [k]: v || undefined })} options={[{ value: "", label: required ? "Choose" : "None" }, ...heads.map((h) => ({ value: h, label: h }))]} /></div>)}
        <div className="flex flex-wrap items-end gap-2"><Button type="submit" disabled={!(cols.date && cols.description && cols.amount)}>Save preset</Button>{preset && <Button onClick={() => { savePreset(text, null); onSaved(); }}>Delete preset</Button>}{!(cols.date && cols.description && cols.amount) && <p className="w-full text-xs text-muted-foreground">Choose the date, description and amount columns to save.</p>}</div>
      </form>
    </details>
  );
}

/** Finds money possibly paid twice by comparing a bank or card statement CSV with the invoices you have checked. Runs on this device. */
// Dismissals are remembered in this browser (only the suggestion ids, which are dates, amounts and line numbers), so the same suggestion does not come back after a reload or a re-upload.
const DISMISS_KEY = "overbill:dismissed-duplicates";
function loadDismissed(): Set<string> { try { const v = JSON.parse(localStorage.getItem(DISMISS_KEY) ?? "[]"); return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-500) : []); } catch { return new Set(); } }
function saveDismissed(s: Set<string>) { try { localStorage.setItem(DISMISS_KEY, JSON.stringify([...s].slice(-500))); } catch { /* storage unavailable: dismissals last for this visit only */ } }

export function PaymentsCheck() {
  const canTrack = useCan("bank-track");
  const state = useAppState();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [convention, setConvention] = useState<SignConvention | undefined>();
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [reading, setReading] = useState(false);
  const [tracked, setTracked] = useState<Set<string>>(new Set());
  const [dismissed, setDismissed] = useState<Set<string>>(loadDismissed);
  useEffect(() => saveDismissed(dismissed), [dismissed]);
  const [removed, setRemoved] = useState<Set<number>>(new Set());
  const [relinked, setRelinked] = useState<Map<string, string>>(new Map());

  const [pasteText, setPasteText] = useState("");
  const [fromClipboard, setFromClipboard] = useState(false);
  function loadText(text: string, name = "Pasted rows") {
    setError(""); setConvention(undefined); setTracked(new Set()); setRemoved(new Set()); setRelinked(new Map());
    if (text.length > MAX_BYTES) return setError("That is more than 5 MB of text. Copy a shorter date range.");
    setFile({ name, text });
  }
  // Paste anywhere on the page: copy the rows from your bank's website or a spreadsheet, then press Ctrl/Cmd+V.
  useEffect(() => {
    const onPaste = (ev: ClipboardEvent) => {
      const t = ev.target as HTMLElement | null;
      if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.isContentEditable)) return;
      const text = ev.clipboardData?.getData("text") ?? "";
      if (text.trim().split(/\r?\n/).length < 1 || !text.trim()) return;
      ev.preventDefault();
      loadText(text, "Pasted from clipboard"); setFromClipboard(true);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  // A statement dropped in the upload flow (bank file, or a sheet that is really a statement) arrives here, ready to check.
  useEffect(() => { const h = takeStatement(); if (h) queueMicrotask(() => loadText(h.csv, h.name)); }, []);

  const [presetRev, setPresetRev] = useState(0);
  const preset = useMemo(() => { void presetRev; return file ? presetFor(file.text) : undefined; }, [file, presetRev]);
  const parsed: ParsedStatement | null = useMemo(() => (file ? parseStatement(file.text, { convention, columns: preset?.columns }) : null), [file, convention, preset]);
  const dups = useMemo(() => (parsed && !parsed.error && !parsed.ambiguous ? findDuplicatePayments(parsed.txs, state.invoices) : []), [parsed, state.invoices]);
  const { shown, dismissed: hidden } = useMemo(() => applyCorrections(dups, { dismissed, removed, relinked }), [dups, dismissed, removed, relinked]);

  const splits = useMemo(() => (parsed && !parsed.error && !parsed.ambiguous ? findSplitSettlements(parsed.txs, state.invoices) : []), [parsed, state.invoices]);
  const subs = useMemo(() => (parsed && !parsed.error && !parsed.ambiguous ? findSubscriptions(parsed.txs) : []), [parsed]);

  const upload = useRef(0); // the newest selection wins: a slow read of an earlier file must not replace it
  async function onFiles(files: File[]) {
    const f = files[0];
    const mine = ++upload.current;
    setReading(false); setError(""); setNote(""); setFile(null); setConvention(undefined); setTracked(new Set()); setRemoved(new Set()); setRelinked(new Map());
    if (!f) return;
    // Bank files (ofx, qbo, qif, camt xml, mt940) and spreadsheets are read on this device into the same rows.
    if (!/\.(csv|txt|tsv|ofx|qbo|qif|xml|sta|mt940|940|xlsx|xlsm|xls|ods)$/i.test(f.name)) return setError("Please choose a bank or card export: CSV, Excel, OFX, QBO, QIF, camt XML or MT940.");
    if (f.size > MAX_BYTES) return setError("That file is larger than 5 MB. Export a shorter date range.");
    setReading(true);
    try {
      let text = await f.text(), sheetNote = "";
      const bankText = /\.txt$/i.test(f.name) && (looksLikeMt940(text) || looksLikeOfx(text) || looksLikeQif(text)); // a bank file saved as .txt
      if (bankText || !/\.(csv|txt)$/i.test(f.name)) { // other formats are opened on this device first
        const x = await expandBundle([f], { parse: async () => { throw new Error("n/a"); } });
        const isXml = /\.xml$/i.test(f.name); // an XML that is not a bank statement (an e-invoice) is not rows of payments
        const st = x.statements[0] ?? (!isXml && x.files[0] ? { csv: await x.files[0].text() } : null);
        if (!st) { if (mine === upload.current) setError(x.rejected[0]?.reason ?? "No rows of transactions were found in that file."); return; }
        text = st.csv;
        const sheets = x.statements.length || x.files.length;
        sheetNote = x.notes.map((n) => ` ${n}`).join("");
        if (sheets > 1) sheetNote += ` This file has ${sheets} sheets of transactions; only the first was read. Export the others separately and check them one by one.`;
      }
      const saved = normalizeWithTemplate(text, loadTemplates()); // a layout saved on the Books page reads this file exactly
      if (saved) text = saved.csv;
      if (mine === upload.current) { setFile({ name: f.name, text }); setConvention(saved ? "negative-out" : rememberedConvention(text)); setNote((saved ? `Read with your saved layout “${saved.template.name}”${saved.skipped ? `. ${saved.skipped} row${saved.skipped === 1 ? "" : "s"} could not be read and were left out` : ""}.` : "") + sheetNote); }
    } catch { if (mine === upload.current) setError("That file could not be read. Try exporting it again."); }
    finally { if (mine === upload.current) setReading(false); }
  }

  const set = <T,>(setter: (fn: (p: T) => T) => void, fn: (p: T) => T) => setter(fn);
  const addTo = (id: string) => set(setDismissed, (p: Set<string>) => new Set(p).add(id));

  function track(d: DuplicatePayment) {
    const inv = d.invoice;
    if (!inv) return;
    const title = `Possible double payment: ${inv.number}`;
    // Re-uploading the same statement must not open a second case for the same claim.
    // The key is the suggestion's own id (its dates, amounts and statement lines), so two different double payments on one invoice are two cases, and the same one is never two.
    const key = `bank:${d.id}`;
    if (state.recovery.some((r) => r.findingId === key || (r.invoiceId === inv.id && r.title === title && !r.findingId))) { setTracked((t) => new Set(t).add(d.id)); return; }
    actions.addRecovery({
      vendorId: inv.vendorId, vendorName: inv.vendorName, invoiceId: inv.id, findingId: key, currency: inv.currency, amount: d.refundable.toFixed(2),
      title, notes: `${d.reasons.join(" ")} Suggested by comparing a bank statement in Overbill and checked by me. Not yet confirmed with the vendor.`,
    });
    setTracked((t) => new Set(t).add(d.id));
  }

  const resultsReady = parsed && !parsed.error && !parsed.ambiguous;
  return (
    <div className="mx-auto max-w-3xl lg:max-w-none">
      <p className="mb-2 text-sm"><Link href="/pay-run" className="inline-flex min-h-11 items-center gap-1 rounded-full bg-card px-4 ring-1 ring-border"><ChevronLeft className="-ml-1 size-4" aria-hidden />Bills to pay</Link></p>
      <header className="mb-4">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Paid twice?</h1>
        <p className="mt-1 text-sm text-muted-foreground">Drop a bank or card statement (CSV). Overbill compares it with your invoices to suggest payments that may have been made more than once. The file is read on this device and never uploaded or saved.</p>
      </header>

      <FileDropzone onFiles={(f) => { setFromClipboard(false); void onFiles(f); }} accept=".csv,.txt,.tsv,.ofx,.qbo,.qif,.xml,.sta,.mt940,.940,.xlsx,.xlsm,.xls,.ods" inputLabel="Choose bank statement" label="Drop your statement here, or paste it" hint="Any CSV from your bank or card, headers optional, or press Ctrl/Cmd+V to paste rows, up to 5 MB" />
      <details className="mt-4 rounded-xl bg-card p-4 ring-1 ring-border">
        <summary className="min-h-11 cursor-pointer text-sm font-medium">Or paste rows from your bank’s website or a spreadsheet</summary>
        <label htmlFor="stmt-paste" className="sr-only">Statement rows</label>
        <Textarea id="stmt-paste" rows={6} value={pasteText} onChange={(e) => setPasteText(e.target.value)} placeholder={"03/11/2026   NORTHWIND HOSTING NW-47   -166.98\n10/11/2026   NORTHWIND HOSTING NW-47   -166.98"} className="mt-2 text-sm" />
        <div className="mt-2 flex justify-end"><Button variant="primary" disabled={!pasteText.trim()} onClick={() => { setFromClipboard(false); loadText(pasteText); }}>Check pasted rows</Button></div>
      </details>
      {fromClipboard && file && <p role="status" className="mt-2 inline-flex items-center gap-2 rounded-full bg-muted px-3 py-1 text-xs">Pasted from clipboard</p>}
      {reading && <p role="status" className="mt-3 animate-pulse rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">Reading the statement…</p>}
      {note && <p role="status" className="mt-4 rounded-xl bg-muted px-4 py-3 text-sm">{note}</p>}
      {error && <p role="alert" className="mt-4 rounded-xl bg-bad-bg px-4 py-3 text-sm text-bad">{error}</p>}
      {parsed?.error && <p role="alert" className="mt-4 rounded-xl bg-bad-bg px-4 py-3 text-sm text-bad">{parsed.error}</p>}

      {file && <ColumnPreset key={`${file.name}-${presetRev}`} text={file.text} preset={preset} onSaved={() => { setConvention(rememberedConvention(file.text)); setRemoved(new Set()); setRelinked(new Map()); setPresetRev((n) => n + 1); }} />}

      {parsed?.ambiguous && (
        <section aria-label="Choose how amounts are signed" className="mt-4 rounded-xl bg-warn-bg p-4 text-warn ring-1 ring-warn-line">
          <h2 className="flex items-center gap-2 text-base font-semibold"><TriangleAlert className="size-4 shrink-0" aria-hidden />Which amounts are payments you made?</h2>
          <p className="mt-1 text-sm text-foreground/80">{file?.name} has a single Amount column, so it doesn’t say whether an amount is money out or money in. Banks differ (most bank accounts show payments as negative, most card statements show purchases as positive and refunds as negative), and a wrong guess would show a refund as a payment. Pick one; Overbill remembers it for files with these column names.</p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            {(["negative-out", "positive-out"] as const).map((c) => (
              <Button key={c} variant={parsed.suggested === c ? "primary" : "secondary"} className="h-auto min-h-11 whitespace-normal py-2 text-left" onClick={() => { if (file) rememberConvention(file.text, c); setConvention(c); }}>{c === "positive-out" ? "Positive amounts are payments I made (typical for card statements)" : "Negative amounts are payments I made (typical for bank accounts)"}{parsed.suggested === c ? ", looks like this file" : ""}</Button>
            ))}
          </div>
        </section>
      )}

      {resultsReady && parsed && (
        <section aria-label="Results" className="mt-5 space-y-3">
          <div className="rounded-xl bg-muted/60 px-4 py-3 text-sm text-muted-foreground">
            <p>Checked <strong className="text-foreground">{parsed.txs.length}</strong> payment{parsed.txs.length === 1 ? "" : "s"} from {file?.name}.
              {parsed.incoming.length > 0 && <> <strong className="text-foreground">{parsed.incoming.length}</strong> incoming (money received, ignored).</>}
              {parsed.unreadable.length > 0 && <> <strong className="text-foreground">{parsed.unreadable.length}</strong> row{parsed.unreadable.length === 1 ? "" : "s"} couldn’t be read.</>}</p>
            {parsed.convention && <p className="mt-1 text-xs">Reading amounts as: {CONVENTION_LABEL[parsed.convention]}.{" "}
              {parsed.convention !== "split-columns" && <button type="button" className="min-h-11 cursor-pointer font-semibold text-primary hover:underline" onClick={() => { const next = parsed.convention === "negative-out" ? "positive-out" : "negative-out"; if (file) rememberConvention(file.text, next); setConvention(next); setRemoved(new Set()); setRelinked(new Map()); }}>That’s wrong, switch</button>}</p>}
            <p className="mt-1 text-xs">Statement currency isn’t read: amounts are compared with invoice totals as written, so check the currency matches.</p>
          </div>

          {splits.length > 0 && (
            <div className="rounded-xl bg-card p-4 ring-1 ring-border" data-testid="split-settlements">
              <h2 className="text-base font-semibold">Bills paid in parts or together ({splits.length})</h2>
              <p className="mt-1 text-xs text-muted-foreground">These amounts add up exactly. It is a suggestion: nothing is marked paid.</p>
              <ul className="mt-2 divide-y divide-line text-sm">
                {splits.map((s) => (
                  <li key={s.txs.map((t) => t.line).join("-")} className="py-2">
                    <p className="font-medium">{s.vendorName}: {s.kind === "parts" ? `${s.txs.length} payments make up one bill` : `one payment covers ${s.bills.length} bills`}</p>
                    <p className="text-muted-foreground">{s.txs.map((t) => `${formatMoney(t.amount, s.currency as never)} on ${fmtDate(t.date)}`).join(" + ")}</p>
                    <p>{s.bills.map((b, i) => <span key={b.id}>{i > 0 && ", "}<Link href={`/invoices/${b.id}`} className="font-semibold text-primary hover:underline">{b.number}</Link> ({formatMoney(b.total, b.currency)})</span>)}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {subs.length > 0 && (
            <div className="rounded-xl bg-card p-4 ring-1 ring-border" data-testid="subscription-leaks">
              <h2 className="text-base font-semibold">Recurring charges ({subs.length})</h2>
              <p className="mt-1 text-xs text-muted-foreground">Payees charged most months. Rises and double charges are suggestions: check them against your bank app. {subs.reduce((t, x) => t + x.leaks.filter((l) => l.kind === "price_rise").length, 0) > 0 && "Price rises sent without any invoice are easy to miss."}</p>
              <ul className="mt-2 divide-y divide-line text-sm">
                {subs.map((x) => (
                  <li key={x.key} className="py-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="font-medium">{x.name}</span><span className="num text-muted-foreground">{x.latest.toFixed(2)} / month, {x.perYear.toFixed(2)} / year, {x.months} months</span></div>
                    {x.leaks.map((l, i) => <p key={i} className="mt-1 flex items-start gap-1.5 text-warn"><TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /><span>{l.kind === "price_rise" ? "Price rise" : "Charged twice"}: {l.detail} {l.kind === "price_rise" ? `About ${l.impact.toFixed(2)} more per year.` : `Possibly ${l.impact.toFixed(2)} too much.`}</span></p>)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {shown.length === 0 ? (
            <div className="space-y-3"><div className="flex items-start gap-2 rounded-xl bg-ok-bg px-4 py-3 text-ok ring-1 ring-ok-line"><CircleCheck className="mt-0.5 size-5 shrink-0" aria-hidden /><p className="text-sm font-medium">No possible double payments found. That only covers payments that name a vendor or invoice number we have on file, so it isn’t proof nothing was paid twice.</p></div><ContinueFromData ctx={{ skip: ["/payments"] }} className="max-w-none" /></div>
          ) : shown.map((d) => (
            <article key={d.id} className="rounded-xl bg-card p-4 ring-1 ring-border">
              <div className="flex flex-wrap items-center gap-2"><Pill tone={TONE[d.strength]}>{STRENGTH_LABEL[d.strength]}</Pill><span className="text-xs text-muted-foreground">Suggestion, not confirmed</span></div>
              <div className="mt-2 flex items-start justify-between gap-3">
                <h2 className="min-w-0 truncate text-base font-semibold">{d.vendorName}</h2>
                {d.invoice && <p className="num shrink-0 text-right text-lg font-semibold text-warn">{formatMoney(d.refundable, d.invoice.currency)}<span className="block text-xs font-normal text-muted-foreground">possibly paid twice</span></p>}
              </div>
              <h3 className="eyebrow mt-3">Why it was flagged</h3>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">{d.reasons.map((r) => <li key={r}>{r}</li>)}</ul>

              <h3 className="eyebrow mt-3">Payments</h3>
              <ul className="mt-1 divide-y divide-line rounded-xl bg-muted/60 text-sm">
                {d.txs.map((t) => (
                  <li key={t.line} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
                    <span className="min-w-0 flex-1 basis-48"><span className="block text-xs text-muted-foreground">{fmtDate(t.date)}, row {t.line}</span><span className="block break-words">{t.description}</span></span>
                    <span className="num font-medium">{d.invoice ? formatMoney(t.amount, d.invoice.currency) : t.amount}</span>
                    <button type="button" className="min-h-11 cursor-pointer text-xs font-semibold text-primary hover:underline" aria-label={`Not part of this: ${t.description} on ${fmtDate(t.date)}`} onClick={() => set(setRemoved, (p: Set<number>) => new Set(p).add(t.line))}>Not part of this</button>
                  </li>
                ))}
              </ul>

              {d.invoice ? (
                <>
                  <h3 className="eyebrow mt-3">Related invoice</h3>
                  <div className="mt-1 rounded-xl bg-muted/60 px-3 py-2 text-sm">
                    <Link href={`/invoices/${d.invoice.id}`} className="font-semibold text-primary hover:underline">{d.invoice.vendorName}, {d.invoice.number}</Link>
                    <p className="num text-xs text-muted-foreground">Dated {fmtDate(d.invoice.date)}, total {formatMoney(d.invoice.total, d.invoice.currency)}</p>
                    {(d.alternatives?.length ?? 0) > 1 && (
                      <label className="mt-2 block text-xs text-muted-foreground">Wrong invoice? Link another from this vendor
                        <SelectMenu label="Link another invoice from this vendor" className="mt-1" value={d.invoice.id} onChange={(v) => set(setRelinked, (p: Map<string, string>) => new Map(p).set(d.id, v))} options={d.alternatives!.map((i) => ({ value: i.id, label: `${i.number}, ${fmtDate(i.date)}, ${formatMoney(i.total, i.currency)}` }))} /></label>
                    )}
                  </div>
                </>
              ) : <p className="mt-3 text-xs text-muted-foreground">No invoice on file matches, so this can’t be tracked in Recovery. Check whether it should have been one payment.</p>}

              {d.invoice && !canTrack && <UpgradeCard feature="bank-track" className="mt-3" />}
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <Button onClick={() => addTo(d.id)}>Dismiss, this is expected</Button>
                {d.invoice && (canTrack ? <Button variant="primary" disabled={tracked.has(d.id)} onClick={() => track(d)}>{tracked.has(d.id) ? "Added to Recovery" : "Track in Recovery"}</Button> : null)}
              </div>
            </article>
          ))}

          {hidden.length > 0 && (
            <p role="status" className="text-sm text-muted-foreground">{hidden.length} dismissed. <button type="button" className="min-h-11 cursor-pointer font-semibold text-primary hover:underline" onClick={() => setDismissed(new Set())}>Undo all</button></p>
          )}

          {parsed.unreadable.length > 0 && (
            <details className="rounded-xl bg-card p-4 ring-1 ring-border">
              <summary className="min-h-11 cursor-pointer text-sm font-semibold">{parsed.unreadable.length} row{parsed.unreadable.length === 1 ? "" : "s"} couldn’t be read</summary>
              <p className="mt-1 text-xs text-muted-foreground">These were skipped, so any duplicate among them isn’t shown. Fix them in the file and drop it again.</p>
              <ul className="mt-2 space-y-2 text-sm">{parsed.unreadable.slice(0, 50).map((u) => <li key={u.line} className="rounded-lg bg-muted/60 px-3 py-2"><span className="font-medium">Row {u.line}: </span>{u.reason}<span className="mt-0.5 block break-words text-xs text-muted-foreground">{u.raw}</span></li>)}</ul>
              {parsed.unreadable.length > 50 && <p className="mt-2 text-xs text-muted-foreground">and {parsed.unreadable.length - 50} more.</p>}
            </details>
          )}

          {parsed.incoming.length > 0 && (
            <details className="rounded-xl bg-card p-4 ring-1 ring-border">
              <summary className="min-h-11 cursor-pointer text-sm font-semibold">{parsed.incoming.length} incoming row{parsed.incoming.length === 1 ? "" : "s"} ignored</summary>
              <p className="mt-1 text-xs text-muted-foreground">Read as money received under the sign setting above. If these are really your payments, switch the setting.</p>
              <ul className="mt-2 divide-y divide-line text-sm">{parsed.incoming.slice(0, 50).map((t) => <li key={t.line} className={cn("flex justify-between gap-3 py-1.5")}><span className="min-w-0 break-words">{fmtDate(t.date)}, {t.description}</span><span className="num shrink-0">{t.amount}</span></li>)}</ul>
            </details>
          )}
          <p className="text-xs text-muted-foreground">These are possible double payments, not confirmed ones. Partial payments, deposits and instalments can look alike. Overbill never contacts your bank or vendor, Dismissals are remembered in this browser until you choose “Undo all”. Removed payments and changed invoice links last only until you leave this page.</p>
        </section>
      )}
      {!file && !error && <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground"><Landmark className="size-4" aria-hidden />Tip: export the last 3 months from your online banking.</p>}
    </div>
  );
}
