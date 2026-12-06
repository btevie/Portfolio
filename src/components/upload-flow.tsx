"use client";
import { SourceCheck } from "@/components/source-check";
import { ScanSweep } from "@/components/scan-sweep";
import { isOpen } from "@/lib/data/selectors";
import { D } from "@/lib/audit/money";
import { downloadBlob, openFileInTab } from "@/lib/download";
import { useUrlParam } from "@/lib/url-state";
import { celebrate, haptic } from "@/lib/celebrate";
import { useSearchParams } from "next/navigation";
import { PastePreview } from "@/components/paste-preview";
import { splitBills } from "@/lib/extraction/split";
import { shrinkIfHuge } from "@/lib/extraction/shrink-image";
import { PhoneLink } from "@/components/phone-link";
import { applyVendorMemory } from "@/lib/extraction/vendor-memory";
import Link from "next/link";
import { useCallback, useState, useEffect, useRef } from "react";
import { subscribe, takePending, type Dropped } from "@/lib/drop-inbox";
import { expandBundle } from "@/lib/ingest/expand";
import { alreadyOnFile, looksLikeEml } from "@/lib/ingest/batch";
import type { MailLink } from "@/lib/extraction/links";
import { saveRef, useVault } from "@/lib/ref-vault";
import { alreadyRecorded, matchReply, replyEvent, type Mail } from "@/lib/ingest/reply-link";
import { today } from "@/lib/data/selectors";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/cn";
import { reconcile } from "@/lib/extraction/reconcile";
import { Camera, AlertCircle, Check, CheckCircle2, Download, Eye, FileImage, FileSpreadsheet, FileText, HeartPulse, LoaderCircle, ShieldCheck, X } from "lucide-react";
import { useAudited } from "@/lib/data/hooks";
import { effectiveClassification } from "@/lib/data/selectors";
import { isSimulated } from "@/lib/evidence";
import { isValidDecimal } from "@/lib/audit/money";
import { amountOrRaw, localISODate } from "@/lib/parse-guards";
import { parseISO } from "@/lib/audit/normalize";
import { CURRENCIES, currencyName, isCurrency } from "@/lib/currencies";
import { actions, getSnapshotState, useAppState } from "@/lib/data/store";
import { buildInvoice } from "@/lib/extraction/build";
import { extractInvoice } from "@/lib/extraction";
import { isLocalAiOn } from "@/lib/extraction/local-ai";
import { CSV_TEMPLATE, MESSY_EXAMPLES, SAMPLE_TEXT } from "@/lib/extraction/parsers";
import { analyzeCsv, CSV_FIELDS, mappedText, missingRequired, rememberMapping, type CsvAnalysis, type CsvMap } from "@/lib/extraction/csv-map";
import { MAX_FILES, MAX_TEXT_CHARS, type ExtractedInvoice, type FieldKey, MAX_DESC_CHARS } from "@/lib/extraction/types";
import { sniffFile, validateFile } from "@/lib/extraction/validate";
import { RULES } from "@/lib/audit/engine";
import { newId } from "@/lib/ids";
import { Button, Card, ClassBadge, Field, fieldClass, Modal, PageHeader, Pill, SectionHeader, SPRING } from "@/components/ui";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { SelectMenu } from "@/components/ui/select-menu";
import { KNOWN_UTILITIES, suggestVendor } from "@/lib/extraction/vendor-suggest";

type JobState = "ready" | "invalid" | "running" | "review" | "done" | "failed" | "mapping" | "duplicate";
interface Job {
  id: string; name: string; size?: number; type?: string; file?: File; text?: string;
  /** The file as the person added it, kept in this tab only (never saved or sent) so it can be viewed and downloaded next to its result. */
  blob?: Blob;
  links?: MailLink[];
  /** Added alongside other items: an exact re-import is then skipped instead of saved twice. */
  batched?: boolean; allowCopy?: boolean;
  state: JobState; progress: number; stage: string; error?: string; extracted?: ExtractedInvoice; invoiceId?: string; csv?: CsvAnalysis;
}

const STAGES = [
  { at: 12, label: "Reading document" }, { at: 40, label: "Extracting fields" },
  { at: 70, label: `Running ${RULES.length} checks` }, { at: 92, label: "Comparing with vendor history" },
];
function downloadCsvTemplate() {
  downloadBlob(CSV_TEMPLATE, "overbill-invoice-template.csv", "text/csv");
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const kb = (n: number) => (n > 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

function Icon({ name, type }: { name: string; type?: string }) {
  if (name.toLowerCase().endsWith(".csv")) return <FileSpreadsheet className="size-5" aria-hidden />;
  if (type?.startsWith("image/")) return <FileImage className="size-5" aria-hidden />;
  return <FileText className="size-5" aria-hidden />;
}

/** What the drop zone says once files are in: how many were added and how far along they are, so the result is visible without scrolling. */
function dropStatus(jobs: Job[]): { title: string; detail?: string } | undefined {
  if (!jobs.length) return undefined;
  const n = jobs.length;
  const count = (s: Job["state"][]) => jobs.filter((j) => s.includes(j.state)).length;
  const done = count(["done"]), working = count(["running"]), waiting = count(["ready"]), review = count(["review", "mapping"]), bad = count(["failed", "invalid"]), dup = count(["duplicate"]);
  const parts = [done && `${done} checked`, working && `${working} reading`, waiting && `${waiting} waiting`, review && `${review} need${review === 1 ? "s" : ""} your confirmation`, bad && `${bad} couldn't be read`, dup && `${dup} already on file`].filter(Boolean) as string[];
  return { title: `${n} file${n === 1 ? "" : "s"} added`, detail: parts.join(", ") };
}

export function UploadFlow() {
  const state = useAppState();
  const [jobs, setJobs] = useState<Job[]>([]);
  // Links like /invoices/new?example=1 open the paste box with one of the messy examples filled in.
  const exampleParam = useSearchParams().get("example"); // null when absent: Number(null) would wrongly be 0
  const example = exampleParam === null ? undefined : MESSY_EXAMPLES[Number(exampleParam)];
  const [tab, setTab] = useUrlParam<"files" | "text">("tab", ["files", "text"], example ? "text" : "files");
  const [text, setText] = useState(example?.text ?? "");
  const [pasted, setPasted] = useState(false);

  // Paste anywhere on the page: copy the bill (an email, a receipt, a note) and press Ctrl/Cmd+V. It lands in the paste box, ready to check.
  useEffect(() => {
    const onPaste = (ev: ClipboardEvent) => {
      const t = ev.target as HTMLElement | null;
      if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.isContentEditable)) return;
      if (ev.clipboardData && ev.clipboardData.files.length > 0) return; // pasted files and screenshots are handled as files
      const clip = ev.clipboardData?.getData("text") ?? "";
      if (!clip.trim()) return;
      ev.preventDefault();
      setText(clip.slice(0, MAX_TEXT_CHARS)); setTab("text"); setPasted(true);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  // Overlapping runs (a paste during a batch) must not clear "busy" early, and a job is only ever read once.
  const active = useRef(0);
  const claimed = useRef(new Set<string>());
  const begin = () => { active.current += 1; setBusy(true); };
  const end = () => { active.current = Math.max(0, active.current - 1); if (active.current === 0) setBusy(false); };
  const patch = useCallback((id: string, p: Partial<Job>) => setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...p } : j))), []);

  /** A reply email: written to a case straight away when sender and invoice number agree, otherwise offered as a button. */
  const [suggested, setSuggested] = useState<{ name: string; mail: Mail; file: File; id: string; title: string; why: string }[]>([]);
  function record(id: string, mail: Mail): string | null {
    const r = getSnapshotState().recovery.find((x) => x.id === id);
    if (!r) return "That case no longer exists.";
    const event = replyEvent(mail, today());
    return alreadyRecorded(r, event) ? "that reply is already on the timeline." : actions.recordRecoveryEvent(id, event);
  }
  const asBill = useRef(new WeakSet<File>());
  async function unpack(list: File[]): Promise<{ files: File[]; notes: string[]; links?: Map<File, MailLink[]> }> {
    if (list.every((f) => asBill.current.has(f))) return { files: list, notes: [] };
    if (!list.some((f) => /\.(zip|eml)$/i.test(f.name))) return { files: list, notes: [] };
    const x = await expandBundle(list);
    const files = [...x.files], notes = [...x.notes];
    for (const { name, mail, file, taken } of x.mails) {
      const s = getSnapshotState();
      const hit = mail.billLines?.length ? null : matchReply(mail, s.recovery, s.invoices);
      if (!hit || (taken && !hit.strong)) { if (!taken) files.push(file); continue; }
      if (hit.strong) { const err = record(hit.record.id, mail); notes.push(err ? `${name}: ${err}` : `${name}: added as a reply to "${hit.record.title}" (${hit.why}).`); }
      else setSuggested((p) => [...p, { name, mail, file, id: hit.record.id, title: hit.record.title, why: hit.why }]);
    }
    return { files, notes, links: x.links };
  }

  async function addFiles(list: FileList | File[]) {
    const { files: incoming, notes, links } = await unpack(Array.from(list));
    const batched = incoming.length + jobs.length > 1;
    const room = MAX_FILES - jobs.length;
    if (incoming.length > room) notes.unshift(`You can check up to ${MAX_FILES} files at once; ${incoming.length - Math.max(room, 0)} were skipped.`);
    setNotice(notes.join(" "));
    // Cheap checks on the browser-reported name/type/size first, then the file's real leading bytes.
    let shrunk = 0;
    const next: Job[] = await Promise.all(incoming.slice(0, Math.max(room, 0)).map(async (orig) => {
      const f = await shrinkIfHuge(orig); // a photo over the size limit is made smaller on this device instead of refused
      if (f !== orig) shrunk++;
      const error = validateFile(f) ?? (await sniffFile(f));
      return { id: newId(), links: links?.get(orig), batched, name: f.name, size: f.size, type: f.type, file: f, blob: f, state: error ? "invalid" : "ready", progress: 0, stage: "", error: error ?? undefined } as Job;
    }));
    setJobs((js) => [...js, ...next]);
    if (shrunk) setNotice([...notes, `${shrunk} large photo${shrunk === 1 ? " was" : "s were"} made smaller on this device so it can be read. Nothing was uploaded.`].join(" "));
  }

  function remove(id: string) { setJobs((js) => js.filter((j) => j.id !== id)); }

  /** Extract → (optional human review) → store. The File reference is dropped as soon as processing finishes or needs review. */
  async function process(job: Job, override?: ExtractedInvoice, csvText?: string) {
    if (override === undefined && csvText === undefined) { if (claimed.current.has(job.id)) return; claimed.current.add(job.id); }
    patch(job.id, { state: "running", error: undefined, progress: 4, stage: STAGES[0].label });
    try {
      let extracted = override;
      if (!extracted) {
        let fileText = csvText ?? (job.file && job.name.toLowerCase().endsWith(".csv") ? await job.file.text() : undefined);
        if (fileText !== undefined && csvText === undefined) {
          // Column names that are not Overbill's own need the user's confirmation before anything is read from them.
          const a = analyzeCsv(fileText);
          if (a.status === "confirm") { patch(job.id, { state: "mapping", progress: 0, stage: "", csv: a, file: undefined }); return; }
          fileText = a.text;
        }
        const fileData = job.file && /\.(pdf|eml|png|jpe?g|webp)$/i.test(job.name) ? await job.file.arrayBuffer() : undefined;
        patch(job.id, { progress: STAGES[1].at, stage: STAGES[1].label });
        const isPdf = fileData && job.name.toLowerCase().endsWith(".pdf");
        const rawAiPayload = job.text ?? fileText;
        // Only when the person switched the on-device AI reader on in Settings. Nothing is posted anywhere by default.
        if ((rawAiPayload || isPdf) && isLocalAiOn()) {
          try {
            let contentToSend = rawAiPayload;
            let fileTypeToSend: "text" | "csv" | "pdf" = job.text !== undefined ? "text" : "csv";
            let isBase64 = false;

            if (isPdf && fileData) {
              const bytes = new Uint8Array(fileData);
              let binary = "";
              for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
              contentToSend = btoa(binary);
              fileTypeToSend = "pdf";
              isBase64 = true;
            }

            const aiRes = await fetch("/api/ai-audit", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ content: contentToSend, fileType: fileTypeToSend, isBase64 }),
            });
            if (aiRes.ok) extracted = await aiRes.json();
          } catch {}
        }
        if (!extracted) {
          // Photos and scans report how far the text reader has got, so the bar moves instead of sitting still.
          const onOcr = (e: Event) => { const d = (e as CustomEvent<{ fraction: number; stage: string }>).detail; patch(job.id, { progress: Math.round(12 + d.fraction * 33), stage: d.stage }); };
          window.addEventListener("overbill:ocr-progress", onOcr);
          try { extracted = await extractInvoice(job.text !== undefined ? { kind: "text", text: job.text } : { kind: "file", name: job.name, type: job.type ?? "", size: job.size ?? 0, text: fileText, data: fileData }, { defaultCurrency: state.settings.currency }); } finally { window.removeEventListener("overbill:ocr-progress", onOcr); }
        }
        extracted = applyVendorMemory(extracted, getSnapshotState());
        // A medical bill is always confirmed by the person first: a misread figure here costs the most.
        if (extracted.medical) extracted = { ...extracted, lowConfidence: [...new Set([...extracted.lowConfidence, "vendorName", "date", "total"])] as ExtractedInvoice["lowConfidence"] };
        // A scanned name that is close to, but not exactly, a vendor you already have (or a common utility) is probably a misread: ask instead of saving it.
        if (suggestVendor(extracted.vendorName, [...getSnapshotState().vendors.map((x) => x.name), ...KNOWN_UTILITIES]) && !extracted.lowConfidence.includes("vendorName")) extracted = { ...extracted, lowConfidence: [...extracted.lowConfidence, "vendorName"] };
        if (extracted.lowConfidence.length) { patch(job.id, { state: "review", progress: 45, stage: "Needs your confirmation", extracted, file: undefined }); return; }
      }
      for (const s of STAGES.slice(2)) { patch(job.id, { progress: s.at, stage: s.label }); await sleep(60); }
      // Checked after the last wait and before saving, with no await in between, so a twin that arrived meanwhile is still caught.
      const { invoice, newVendor } = buildInvoice(extracted, getSnapshotState());
      const twin = job.batched && !job.allowCopy ? alreadyOnFile(invoice, getSnapshotState().invoices) : undefined;
      if (twin) { patch(job.id, { state: "duplicate", progress: 100, stage: "Already on file", invoiceId: twin.id, file: undefined, extracted }); return; }
      actions.addInvoices([invoice], newVendor ? [newVendor] : []);
      // A contract end date printed on the bill becomes the vendor's renewal date, unless the person already set one.
      if (extracted.contractEnd && extracted.contractEnd >= localISODate()) { const v = getSnapshotState().vendors.find((x) => x.id === invoice.vendorId); if (v && !v.contract?.renewalDate) actions.updateVendor(v.id, { contract: { ...v.contract, renewalDate: extracted.contractEnd } }); }
      patch(job.id, { state: "done", progress: 100, stage: "Done", invoiceId: invoice.id, file: undefined, extracted: undefined });
    } catch (e) {
      haptic([40, 60, 40]); // a short double buzz: this one did not work
      patch(job.id, { state: "failed", progress: 0, stage: "", file: undefined, error: e instanceof Error ? e.message : "Something went wrong reading this invoice." });
    }
  }

  async function runAll() {
    begin();
    try { for (const j of jobs.filter((x) => x.state === "ready")) await process(j); } finally { end(); }
  }

  /** The source of an email, pasted as text, is read like a dropped .eml file. */
  function addEml(source: string) { intake.current({ files: [new File([source], "pasted-email.eml", { type: "message/rfc822" })], text: "" }); }

  function addText() {
    const t = text.trim();
    if (!t) return;
    if (t.length > MAX_TEXT_CHARS) { setNotice(`Pasted text is longer than ${MAX_TEXT_CHARS.toLocaleString()} characters.`); return; }
    if (looksLikeEml(t)) { setText(""); addEml(t); return; }
    // One paste may hold several bills (divider lines, or "Vendor:" repeated): check each as its own invoice.
    const bills = splitBills(t);
    const made: Job[] = bills.map((b, n) => ({ id: newId(), name: bills.length > 1 ? `Pasted bill ${n + 1} of ${bills.length}` : "Pasted invoice text", batched: bills.length + jobs.length > 1, text: b, blob: new Blob([b], { type: "text/plain" }), type: "text/plain", state: "ready", progress: 0, stage: "" }));
    setJobs((js) => [...js, ...made]);
    setText("");
    begin();
    (async () => { for (const j of made) await process(j); })().finally(end);
  }

  const ready = jobs.filter((j) => j.state === "ready");

  // Paste / drop from anywhere in the app lands here and is checked straight away.
  const autoRun = useRef(false);
  const intake = useRef<(d: Dropped) => void>(() => {});
  const handleDrop = (d: Dropped) => {
    if (d.files.length) { autoRun.current = true; void addFiles(d.files); return; }
    const t = d.text.trim();
    if (!t) return;
    if (t.length > MAX_TEXT_CHARS) { setNotice(`Pasted text is longer than ${MAX_TEXT_CHARS.toLocaleString()} characters.`); return; }
    if (looksLikeEml(t)) { addEml(t); return; }
    const job: Job = { id: newId(), batched: jobs.length > 0, name: "Pasted invoice text", text: t, state: "ready", progress: 0, stage: "" };
    setJobs((js) => [...js, job]);
    begin();
    process(job).finally(end);
  };
  useEffect(() => { intake.current = handleDrop; });
  useEffect(() => {
    const first = takePending();
    if (first) intake.current(first);
    return subscribe((d) => intake.current(d));
  }, []);
  useEffect(() => {
    if (!autoRun.current || busy || !ready.length) return;
    autoRun.current = false;
    void runAll();
  }, [busy, ready.length]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageHeader title="Check an invoice" description="Upload or paste a bill to check it against your history." />
      <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-4">
          <ol aria-label="How it works" className="hidden grid-cols-3 gap-2 sm:grid">
            {["Add your bill", "We check it against your history", "See what we found"].map((s, n) => (
              <motion.li key={s} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.08 * n, ease: [0.23, 1, 0.32, 1] }}
                className="flex flex-col items-start gap-1.5 rounded-lg border bg-card px-3 py-2.5 text-xs text-muted-foreground shadow-xs sm:flex-row sm:items-center sm:gap-2.5 sm:text-sm">
                <span className="num grid size-6 shrink-0 place-items-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{n + 1}</span>{s}
              </motion.li>
            ))}
          </ol>
          <Tabs value={tab} onValueChange={(v) => setTab(v as "files" | "text")}>
            <TabsList variant="line" aria-label="Input method" className="h-11 gap-4 border-b border-line">
              <TabsTrigger value="files" className="min-h-11 flex-none px-1 data-active:bg-transparent data-active:shadow-none dark:data-active:bg-transparent focus-visible:ring-0">Upload files</TabsTrigger>
              <TabsTrigger value="text" className="min-h-11 flex-none px-1 data-active:bg-transparent data-active:shadow-none dark:data-active:bg-transparent focus-visible:ring-0">Paste text</TabsTrigger>
            </TabsList>
          </Tabs>

          {tab === "files" ? (
            <>
              <label className="pointer-fine:hidden inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground active:scale-[0.98]">
                <Camera className="size-5" aria-hidden />Snap a bill
                <input type="file" accept="image/*" capture="environment" className="sr-only" aria-label="Take a photo of an invoice" onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ""; }} />
              </label>
              <FileDropzone
                onFiles={addFiles} accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.eml,.zip" inputLabel="Choose invoice files" label="Drag invoices here" status={dropStatus(jobs)}
                hint={`PDF, photo, email, CSV or ZIP · up to ${MAX_FILES} files`}
              />
              <details className="rounded-lg bg-muted/60 px-3 py-2 text-sm" data-testid="email-tip">
                <summary className="min-h-9 cursor-pointer font-medium">Tip: check a whole year of bills in seconds</summary>
                <ol className="mt-1 list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
                  <li>In Gmail, Apple Mail or Outlook, search for <code className="rounded bg-card px-1">factuur OR invoice OR zorgnota</code>.</li>
                  <li>Select the results and drag them here (Apple Mail, Outlook), or save them as .eml files first (Gmail: ⋮ then Download message).</li>
                  <li>With 4+ months of history Overbill can spot price creep and sudden jumps. Up to {MAX_FILES} files at once.</li>
                </ol>
              </details>
              <div className="pointer-fine:block hidden"><PhoneLink onFile={(f) => void addFiles([f])} /></div>
              <p role="note" className="text-xs leading-relaxed text-muted-foreground">Nothing is uploaded. For photos, you check the numbers before anything is tested.</p>
            </>
          ) : (
            <Card className="p-4">
              <label htmlFor="paste" className="mb-1 block text-sm font-medium">Paste invoice text{pasted && <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs font-normal">Pasted from clipboard</span>}</label>
              <p className="mb-2 text-xs text-muted-foreground">Paste an email, receipt or note, in English or Dutch. You see what was read before anything is checked.</p>
              <Textarea id="paste" value={text} onChange={(e) => setText(e.target.value)} rows={11} placeholder={"Paste anything, for example:\n\nNorthwind Hosting, invoice 2026-0047\nServer 166.98\nBackup add-on 9.99\nTotal 176.97"} className="text-sm leading-relaxed" />
              <PastePreview text={text} />
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span>Try a messy one:</span>{MESSY_EXAMPLES.map((x) => <button key={x.label} type="button" onClick={() => setText(x.text)} className="inline-flex min-h-9 cursor-pointer items-center rounded-full bg-muted px-3 font-medium text-foreground hover:bg-accent">{x.label}</button>)}</div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <button type="button" onClick={downloadCsvTemplate} className="mr-4 cursor-pointer text-sm font-medium text-primary hover:underline">Download CSV template</button><button type="button" onClick={() => setText(SAMPLE_TEXT)} className="cursor-pointer text-sm font-medium text-primary hover:underline">Insert a sample invoice</button>
                <Button variant="primary" disabled={!text.trim() || busy} onClick={addText}>Check pasted invoice</Button>
              </div>
            </Card>
          )}

          <p role="status" className="min-h-5 text-sm text-warn">{notice}</p>
          {suggested.map((x) => (
            <div key={`${x.name}-${x.id}`} role="group" aria-label="Possible vendor reply" className="rounded-xl border border-line bg-card p-3 text-sm">
              <p className="break-words">{x.name} may be a reply on &ldquo;{x.title}&rdquo; ({x.why}).</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => { const err = record(x.id, x.mail); setSuggested((p) => p.filter((y) => y !== x)); setNotice(err ?? "Added to the case timeline."); }}>Add to that case</Button>
                <Button size="sm" onClick={() => { setSuggested((p) => p.filter((y) => y !== x)); asBill.current.add(x.file); void addFiles([x.file]); }}>No, check it as a bill</Button>
              </div>
            </div>
          ))}

          {jobs.length > 0 && (
            <Card>
              <SectionHeader title={`${jobs.length} item${jobs.length === 1 ? "" : "s"}`} description="Files are read on this device and never sent to a server." />
              <ul className="divide-y divide-line">
                <AnimatePresence initial={false}>{jobs.map((j) => <JobRow key={j.id} job={j} busy={busy} onAnyway={() => { const e = j.extracted; if (e) void process({ ...j, allowCopy: true }, e); }} onRemove={() => remove(j.id)} onConfirm={(e) => process(j, e)} onMap={(map) => { const a = j.csv; if (!a) return; rememberMapping(a, map); process(j, undefined, mappedText(a, map)); }} />)}</AnimatePresence>
              </ul>
              {ready.length > 0 && (
                <div className="flex justify-end border-t border-line p-4"><Button variant="primary" disabled={busy} onClick={runAll}>{busy ? <LoaderCircle className="ig-spin size-4" aria-hidden /> : null}Read and check {ready.length} invoice{ready.length === 1 ? "" : "s"}</Button></div>
              )}
            </Card>
          )}
        </div>

        <aside className="space-y-3 sm:space-y-4">
          <Card className="p-4 sm:p-5">
            <h2 id="privacy-demo-limits" className="display flex items-center gap-2 text-base font-semibold"><ShieldCheck className="size-4 text-primary" aria-hidden />Private on this device</h2>
            <p className="mt-2 text-sm text-muted-foreground">Your bills are read here in your browser and never uploaded. What we read from them is saved on this device only, unencrypted unless you turn on the lock.</p>
            <p className="mt-2 text-sm text-muted-foreground">We check the maths, tax, duplicates, prices against your history, and unexpected fees.</p>
          </Card>
          <details className="rounded-xl bg-card p-4 text-sm text-muted-foreground ring-1 ring-line max-sm:hidden sm:p-5">
            <summary className="cursor-pointer text-base font-semibold text-ink">Using a spreadsheet (CSV)?</summary>
            <button type="button" onClick={downloadCsvTemplate} className="mt-2 inline-flex min-h-11 cursor-pointer items-center font-semibold text-primary hover:underline">Download a CSV template</button>
            <p>Needs a header row with <code>description, quantity, unit_price</code>. Extra columns such as <code>vendor, invoice_date, due_date, currency, tax</code> are optional.</p>
          </details>
        </aside>
      </div>
    </>
  );
}

function ResultChip({ id }: { id: string }) {
  const { state, audits } = useAudited();
  const a = audits[id];
  const c = a ? effectiveClassification(state, a, audits) : null;
  const invoice = state.invoices.find((i) => i.id === id);
  useEffect(() => { if (c === "CLEAR" && !invoice?.isCredit && !invoice?.medical && !(invoice && isSimulated(invoice))) celebrate({ kind: "clear", message: "Done. Nothing flagged (not a guarantee)" }); }, [c, invoice]);
  if (!a || !c) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {invoice?.isCredit ? <Pill tone="info">Credit note</Pill> : invoice && isSimulated(invoice) ? <Pill tone="bad">Simulated: not your bill</Pill> : <ClassBadge value={c} size="sm" />}
      <span className="text-sm text-muted-foreground">{invoice?.isCredit ? "Tracked separately, not audited or payable" : invoice && isSimulated(invoice) ? "Your file was not read. This is a demo example, not an audit." : a.findings.some((f) => !f.informational) ? `${a.findings.filter((f) => !f.informational).length} finding${a.findings.filter((f) => !f.informational).length === 1 ? "" : "s"}` : a.findings.length ? "Nothing flagged. One check could not run (see the notice)" : "Nothing flagged by our checks (not a guarantee)"}</span>
      <Link href={`/invoices/${id}`} className="inline-flex min-h-11 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90">{a.findings.length ? "See what we found" : "Open invoice"}</Link>
      {invoice && !invoice.isCredit && !isSimulated(invoice) && <ScanSweep inv={invoice} findings={a.findings.filter((f) => isOpen(state, f))} />}
    </div>
  );
}

/** Calm three-step progress with a soft scan beam over the active step, instead of a spinner. */
function ScanProgress({ job }: { job: Job }) {
  const reduce = useReducedMotion();
  const isImage = job.type?.startsWith("image/");
  const steps = [
    isImage ? "Enhancing image clarity" : "Reading your document",
    "Extracting line items",
    `Running ${RULES.length} checks`,
  ];
  const active = job.state === "review" ? 2 : job.progress < 40 ? 0 : job.progress < 70 ? 1 : 2;
  return (
    <div className="mt-3" role="group" aria-label={`Progress for ${job.name}`}>
      <ol className="space-y-1.5">
        {steps.map((label, i) => {
          const done = i < active || (job.state === "review" && i <= active);
          const now = i === active && job.state === "running";
          return (
            <li key={label} aria-current={now ? "step" : undefined} className={cn("flex items-center gap-2.5 text-sm transition-colors", now ? "text-foreground" : done ? "text-muted-foreground" : "text-muted-foreground/70")}>
              <span className={cn("grid size-5 shrink-0 place-items-center rounded-full text-xs font-semibold transition-colors", done ? "bg-primary text-primary-foreground" : now ? "bg-primary/15 text-primary ring-1 ring-primary/40" : "bg-muted text-muted-foreground")}>{done ? <Check className="size-3" aria-hidden /> : i + 1}</span>
              <span>{label}{now ? "…" : ""}</span>
            </li>
          );
        })}
      </ol>
      <div role="progressbar" aria-label={`Progress for ${job.name}`} aria-valuenow={job.progress} aria-valuemin={0} aria-valuemax={100} className="relative mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
        <motion.div className="relative h-full overflow-hidden rounded-full bg-primary" initial={false} animate={{ width: `${job.progress}%` }} transition={SPRING}>
          {!reduce && job.state === "running" && <span aria-hidden className="shimmer-x absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent" />}
        </motion.div>
      </div>
      <p className="sr-only" aria-live="polite">{job.stage}</p>
      <p className="num mt-1 text-right text-xs text-muted-foreground">{job.progress}%</p>
    </div>
  );
}

/** Thumbnail, "View" and "Download" for what the person added. The address behind the preview lives only while this row is on screen. */
function Attachment({ job }: { job: Job }) {
  const blob = job.blob;
  const isImage = !!blob && /^image\//.test(job.type ?? "");
  const [url, setUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!blob || !isImage) return;
    const u = URL.createObjectURL(blob);
    queueMicrotask(() => setUrl(u));
    return () => { URL.revokeObjectURL(u); setUrl(null); };
  }, [blob, isImage]);
  if (!blob) return null;
  const fileName = job.name.includes(".") ? job.name : `${job.name}.txt`;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {isImage && url && (
        <button type="button" onClick={() => setOpen(true)} aria-label={`View ${job.name}`} className="cursor-pointer overflow-hidden rounded-lg border border-border bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={`Preview of ${job.name}`} className="h-16 w-auto max-w-40 object-cover" />
        </button>
      )}
      <Button size="sm" onClick={() => (isImage ? setOpen(true) : openFileInTab(blob))}><Eye className="size-3.5" aria-hidden />View</Button>
      <Button size="sm" onClick={() => downloadBlob(blob, fileName, job.type || "application/octet-stream")}><Download className="size-3.5" aria-hidden />Download</Button>
      {isImage && url && (
        <Modal open={open} onClose={() => setOpen(false)} title={job.name} wide>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={job.name} className="mx-auto max-h-[70dvh] w-auto max-w-full rounded-lg" />
          <div className="mt-3 flex justify-end"><Button onClick={() => downloadBlob(blob, fileName, job.type || "application/octet-stream")}><Download className="size-4" aria-hidden />Download</Button></div>
        </Modal>
      )}
    </div>
  );
}

function JobRow({ job, busy, onRemove, onConfirm, onMap, onAnyway }: { onAnyway: () => void; job: Job; busy: boolean; onRemove: () => void; onConfirm: (e: ExtractedInvoice) => void; onMap: (m: CsvMap) => void }) {
  return (
    <motion.li layout initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }} transition={{ duration: 0.25, ease: [0.23, 1, 0.32, 1] }} className="px-5 py-4 max-sm:px-3" data-state={job.state}>
      <div className="flex items-start gap-3">
        <span className="relative mt-0.5 grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-border/50 bg-muted text-primary"><Icon name={job.name} type={job.type} />{job.state === "running" && <span aria-hidden className="scan-beam absolute inset-x-0 top-0 h-full motion-reduce:hidden" />}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-3">
            <p className="truncate text-sm font-medium">{job.name} {job.size ? <span className="font-normal text-muted-foreground">({kb(job.size)})</span> : null}</p>
            {job.state !== "running" && !(busy && job.state === "ready") && <button type="button" onClick={onRemove} aria-label={`Remove ${job.name}`} className="cursor-pointer rounded-md p-1.5 text-muted-foreground hover:bg-canvas hover:text-ink"><X className="size-4" /></button>}
          </div>
          {job.state === "ready" && <p className="text-sm text-muted-foreground">Ready to check</p>}
          {(job.state === "invalid" || job.state === "failed") && <p role="alert" className="mt-1 flex items-start gap-1.5 text-sm text-bad"><AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />{job.error}</p>}
          {job.state === "failed" && <p className="mt-1.5 text-sm text-muted-foreground">You can still add this bill without any AI or extra software: paste its text (use the Paste text tab above) or upload it as a CSV.</p>}
          {(job.state === "running" || job.state === "review") && (
            <ScanProgress job={job} />
          )}
          {job.state === "mapping" && job.csv && <MappingForm a={job.csv} onMap={onMap} />}
          {job.state === "review" && job.extracted && <div className="max-sm:-ml-[3.25rem]"><SourceCheck blob={job.blob} name={job.name} extracted={job.extracted} /><ReviewForm e={job.extracted} onConfirm={onConfirm} /></div>}
          {job.state === "done" && job.invoiceId && <div className="mt-1.5"><ResultChip id={job.invoiceId} /></div>}
          {job.state === "duplicate" && <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm"><Pill tone="info">Already on file</Pill><Link href={`/invoices/${job.invoiceId}`} className="font-medium text-primary hover:underline">Open the saved bill</Link><Button size="sm" onClick={onAnyway}>Add anyway and check as a duplicate</Button></div>}
          {job.links && <JobLinks links={job.links} invoiceId={job.invoiceId} />}
          {job.state !== "invalid" && <Attachment job={job} />}
          {job.state === "done" && <p className="mt-1 text-xs text-muted-foreground">The file itself is not saved: only the extracted fields are kept (unencrypted, this browser). View or download it here before you close this page.</p>}
        </div>
      </div>
    </motion.li>
  );
}

function JobLinks({ links, invoiceId }: { links: MailLink[]; invoiceId?: string }) {
  const vault = useVault();
  const vendorId = useAppState().invoices.find((i) => i.id === invoiceId)?.vendorId;
  const [msg, setMsg] = useState("");
  return (
    <ul aria-label="Links found in the email" className="mt-2 space-y-1 text-xs">
      {links.map((l) => <li key={l.url} className="flex flex-wrap items-center gap-2"><span>{l.kind === "cancel" ? "Cancellation link" : "Account portal"}:</span><a href={l.url} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline">{new URL(l.url).host}</a>
        {vendorId && vault.entries && <button type="button" className="min-h-9 cursor-pointer font-medium text-primary hover:underline" onClick={() => saveRef(vendorId, l.kind === "cancel" ? { cancelUrl: l.url } : { portalUrl: l.url }).then(() => setMsg("Saved to the vault."), (e: Error) => setMsg(e.message))}>Save to vault</button>}</li>)}
      <li className="text-muted-foreground">Check the address before you sign in: email senders can be faked.{vendorId && !vault.entries ? " Unlock the vault on the vendor’s page to save these." : ""}</li>
      <li role="status" className="text-ok empty:hidden">{msg}</li>
    </ul>
  );
}

const LABELS: Record<FieldKey, string> = { vendorName: "vendor", number: "invoice number", date: "invoice date", dueDate: "due date", currency: "currency", total: "total" };

function ReviewForm({ e, onConfirm }: { e: ExtractedInvoice; onConfirm: (e: ExtractedInvoice) => void }) {
  const knownVendors = useAppState().vendors.map((x) => x.name);
  const [v, setV] = useState({ vendorName: e.vendorName, number: e.number, date: e.date, dueDate: e.dueDate, currency: e.currency, total: e.total });
  const [medical, setMedical] = useState(Boolean(e.medical));
  const [done, setDone] = useState(false); // one click, one invoice: a double-click or Enter-then-click must not add it twice
  const [checked, setChecked] = useState(e.lowConfidence.length === 0); // flagged fields must be explicitly reviewed
  const flagged = (k: FieldKey) => e.lowConfidence.includes(k);
  const vendorHint = suggestVendor(v.vendorName, [...knownVendors, ...KNOWN_UTILITIES]);
  const [rows, setRows] = useState(e.lines);
  const [edited, setEdited] = useState(false);
  const [recalc, setRecalc] = useState(false);
  const num = (x: string) => x.trim().replace(",", ".");
  const rowsOk = (!edited || rows.length > 0) && rows.every((l) => l.description.trim() && [l.quantity, l.unitPrice, l.total].every((x) => isValidDecimal(num(x)) && !num(x).startsWith("-")));
  const cleanRows = rows.map((l) => ({ ...l, quantity: num(l.quantity), unitPrice: num(l.unitPrice), total: num(l.total) }));
  const sumOf = (kind: "item" | "fee") => cleanRows.filter((l) => l.kind === kind).reduce((a, l) => a.plus(D(l.total)), D(0)).toFixed(2);
  const figures = recalc && rowsOk ? { subtotal: sumOf("item"), fees: sumOf("fee") } : {};
  const editRow = (i: number, k: "description" | "quantity" | "unitPrice" | "total", value: string) => { setEdited(true); setRows(rows.map((l, n) => (n === i ? { ...l, [k]: value } : l))); };
  const rec = reconcile({ ...e, ...figures, lines: rowsOk ? cleanRows : e.lines }, amountOrRaw(v.total));
  // Credit notes are kept as positive amounts, but people write them as "-100", so the sign is accepted and dropped there.
  const totalClean = amountOrRaw(e.isCredit ? v.total.trim().replace(/^[-\u2212]\s*/, "") : v.total);
  // Messy bills often have no number or due date. Those may be left blank: today's date and 30-day terms are used and labelled as assumptions.
  const dateOk = v.date.trim() === "" || parseISO(v.date) !== null, dueOk = v.dueDate.trim() === "" || parseISO(v.dueDate) !== null;
  const valid = Boolean(v.vendorName.trim() && dateOk && dueOk && isCurrency(v.currency) && isValidDecimal(totalClean) && !totalClean.startsWith("-") && checked && rowsOk);
  const finish = (): ExtractedInvoice => {
    const date = v.date.trim() || localISODate();
    const due = v.dueDate.trim() || new Date(Date.parse(`${date}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
    const assumed = [...(e.notes ?? []), ...(!v.date.trim() ? ["No invoice date: today's date was used."] : []), ...(!v.dueDate.trim() ? ["No due date: 30 days after the invoice date was assumed."] : []), ...(!v.number.trim() ? ["No invoice number: duplicate checks by number are limited."] : [])];
    return { ...e, ...v, ...figures, lines: cleanRows, date, dueDate: due, total: totalClean, medical, lowConfidence: [], confirmedFields: e.lowConfidence, notes: [...assumed, ...(edited ? ["You edited the line items before the check."] : [])] };
  };
  const set = (k: keyof typeof v) => (ev: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: ev.target.value });
  return (
    <form className="mt-4 border-t border-border pt-4" onSubmit={(ev) => { ev.preventDefault(); if (valid && !done) { setDone(true); onConfirm(finish()); } }}>
      <p className="mb-4 flex items-start gap-3 rounded-xl bg-warn-bg p-3 text-sm text-warn"><AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />Some invoice details couldn’t be extracted confidently. Review the highlighted fields.</p>
      {medical && <p className="mb-3 flex items-start gap-2 rounded-lg bg-sky-600/10 px-3 py-2 text-sm font-medium text-sky-800 ring-1 ring-sky-600/30 dark:text-sky-200"><HeartPulse className="mt-0.5 size-4 shrink-0" aria-hidden />This looks like a medical bill. Check every figure below against the paper or portal copy.</p>}
      {(e.notes?.length ?? 0) > 0 && <ul className="mb-3 list-disc space-y-1 pl-9 text-xs text-muted-foreground">{e.notes!.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      <p className="mb-3 text-xs text-muted-foreground">Read from your bill: {(Object.keys(LABELS) as FieldKey[]).filter((k) => !flagged(k) && v[k]).map((k) => LABELS[k]).join(", ") || "nothing with certainty"}. Guessed or unclear: {e.lowConfidence.map((k) => LABELS[k]).join(", ") || "none"}. Not found: {(Object.keys(LABELS) as FieldKey[]).filter((k) => !flagged(k) && !v[k]).map((k) => LABELS[k]).join(", ") || "none"}.</p>
      {e.lines.length > 0 && (
        <section aria-labelledby="read-h" className="mb-5 text-sm">
          <h3 id="read-h" className="text-base font-semibold">What Overbill read</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{rows.length} line{rows.length === 1 ? "" : "s"}{e.notes ? ", partly guessed" : ""}. Fix anything that was misread.</p>
          <ul className="mt-3 grid gap-3">{rows.map((l, i) => (
            <li key={i} className="rounded-xl bg-muted/60 p-3">
              <div className="flex items-end gap-1">
                <label className="min-w-0 flex-1"><span className="mb-1 block text-xs text-muted-foreground">Item {i + 1}</span><input aria-label={`Line ${i + 1} description`} className={fieldClass} maxLength={MAX_DESC_CHARS} value={l.description} onChange={(ev) => editRow(i, "description", ev.target.value)} /></label>
                <button type="button" aria-label={`Remove line ${i + 1}`} onClick={() => { setEdited(true); setRows(rows.filter((_, n) => n !== i)); }} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-bad"><X className="size-4" aria-hidden /></button>
              </div>
              <div className="mt-2 grid grid-cols-[minmax(0,0.65fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2 [&_input]:px-2.5">
                {([["quantity", "Qty"], ["unitPrice", "Unit price"], ["total", "Line total"]] as const).map(([k, name]) => (
                  <label key={k} className="min-w-0"><span className="mb-1 block text-xs text-muted-foreground">{name}</span><input aria-label={`Line ${i + 1} ${k === "unitPrice" ? "unit price" : k}`} inputMode="decimal" className={cn(fieldClass, "num text-right")} value={l[k]} onChange={(ev) => editRow(i, k, ev.target.value)} /></label>
                ))}
              </div>
            </li>
          ))}</ul>
          {edited && <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-3"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" checked={recalc} onChange={(ev) => setRecalc(ev.target.checked)} />Recalculate subtotal and fees from these lines (leave off to check the bill&apos;s own figures)</label>}
          {!rowsOk && <p role="alert" className="mt-2 text-bad">Keep at least one line, each with a description and valid numbers.</p>}
        </section>
      )}
      {e.rawText && <details className="mb-3 text-sm"><summary className="min-h-9 cursor-pointer font-medium text-primary">Show the text that was read</summary><pre className="mt-1 max-h-60 overflow-auto rounded-md border border-line bg-card p-3 text-xs whitespace-pre-wrap">{e.rawText}</pre></details>}
      {rows.length > 0 && (
        <p role="status" data-testid="reconcile" className={cn("mb-3 flex items-start gap-2 rounded-lg px-3 py-2 text-sm ring-1", rec.status === "ok" ? "bg-ok-bg text-ok ring-ok-line" : rec.status === "off" ? "bg-warn-bg text-warn ring-warn-line" : "bg-muted text-muted-foreground ring-line")}>
          {rec.status === "ok" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />}
          <span>{rec.message}{rec.dateProblem ? ` ${rec.dateProblem}` : ""}{rec.status === "ok" ? " That is a good sign, not a guarantee: still check the vendor and dates." : ""}</span>
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div style={{ order: flagged("vendorName") ? 0 : 1 }}><Field label="Vendor" htmlFor="rv-vendor" flagged={flagged("vendorName")}><input id="rv-vendor" className={fieldClass} value={v.vendorName} onChange={set("vendorName")} /></Field>
          {vendorHint && <p className="mt-1 text-xs text-muted-foreground" data-testid="vendor-suggestion">Did you mean <strong className="font-semibold text-ink">{vendorHint}</strong>? <button type="button" className="min-h-9 cursor-pointer font-medium text-primary hover:underline" onClick={() => setV({ ...v, vendorName: vendorHint })}>Use this name</button></p>}</div>
        <div style={{ order: flagged("number") ? 0 : 1 }}><Field label="Invoice number" htmlFor="rv-number" flagged={flagged("number")}><input id="rv-number" className={fieldClass} value={v.number} onChange={set("number")} placeholder="Optional" /></Field></div>
        <div style={{ order: flagged("date") ? 0 : 1 }}><Field label="Invoice date" htmlFor="rv-date" flagged={flagged("date")} hint="YYYY-MM-DD, blank = today"><input id="rv-date" className={fieldClass} value={v.date} onChange={set("date")} placeholder="2026-11-25" /></Field></div>
        <div style={{ order: flagged("dueDate") ? 0 : 1 }}><Field label="Due date" htmlFor="rv-due" flagged={flagged("dueDate")} hint="YYYY-MM-DD, blank = 30 days later"><input id="rv-due" className={fieldClass} value={v.dueDate} onChange={set("dueDate")} placeholder="2026-12-25" /></Field></div>
        <div style={{ order: flagged("currency") ? 0 : 1 }}><Field label="Currency" htmlFor="rv-currency" flagged={flagged("currency")}><SelectMenu id="rv-currency" label="Currency" value={v.currency} searchable options={CURRENCIES.map((c) => ({ value: c, label: `${currencyName(c)} (${c})` }))} onChange={(currency) => setV({ ...v, currency })} /></Field></div>
        <div style={{ order: flagged("total") ? 0 : 1 }}><Field label={`Total (${v.currency})`} htmlFor="rv-total" flagged={flagged("total")}><input id="rv-total" inputMode="decimal" className={fieldClass} value={v.total} onChange={set("total")} /></Field></div>
      </div>
      <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 text-sm"><input type="checkbox" checked={medical} onChange={(ev) => setMedical(ev.target.checked)} className="size-5 shrink-0 accent-[var(--primary)]" /><span>This is a medical bill (extra checks, and never marked clear to pay automatically)</span></label>
      {e.lowConfidence.length > 0 && (
        <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-3 text-sm">
          <input type="checkbox" checked={checked} onChange={(ev) => setChecked(ev.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" />
          <span>I checked the highlighted fields ({e.lowConfidence.map((k) => LABELS[k]).join(", ")}) and they match my invoice.</span>
        </label>
      )}
      <div className="mt-3 flex justify-end"><Button type="button" variant="primary" disabled={!valid || done} onClick={() => { if (!valid || done) return; setDone(true); onConfirm(finish()); }}>{done ? "Checking…" : "Confirm and run audit"}</Button></div>
    </form>
  );
}


/** The user picks which column holds what. Nothing is read from a column until they confirm. */
function MappingForm({ a, onMap }: { a: CsvAnalysis; onMap: (m: CsvMap) => void }) {
  const [map, setMap] = useState<CsvMap>(a.map);
  const missing = missingRequired(map);
  const options = [{ value: "-", label: "Not in my file" }, ...a.headers.map((h, i) => ({ value: String(i), label: h || `Column ${i + 1}` }))];
  return (
    <form className="mt-3 rounded-md border border-warn-line bg-warn-bg/40 p-4" onSubmit={(e) => { e.preventDefault(); if (!missing.length) onMap(map); }}>
      <p className="mb-1 text-sm font-medium">This file uses different column names</p>
      <p className="mb-3 text-sm text-muted-foreground">Tell Overbill which column holds what. Guesses are only suggestions: check them against the sample rows. Your choice is remembered for files with the same column names.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {CSV_FIELDS.map((f) => (
          <Field key={f.key} label={`${f.label}${f.required ? " (needed)" : ""}`} htmlFor={`map-${f.key}`}>
            <SelectMenu id={`map-${f.key}`} label={f.label} value={map[f.key] === null ? "-" : String(map[f.key])} options={options} onChange={(v) => setMap({ ...map, [f.key]: v === "-" ? null : Number(v) })} />
          </Field>
        ))}
      </div>
      {a.sample.length > 0 && (
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[420px] text-xs">
          <caption className="mb-1 text-left text-muted-foreground">First rows of your file</caption>
          <thead><tr>{a.headers.map((h, i) => <th key={i} scope="col" className="px-2 py-1 text-left font-medium">{h || `Column ${i + 1}`}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">{a.sample.map((r, n) => <tr key={n}>{a.headers.map((_, i) => <td key={i} className="num px-2 py-1">{r[i] ?? ""}</td>)}</tr>)}</tbody>
        </table></div>
      )}
      {missing.length > 0 && <p role="alert" className="mt-3 text-sm text-bad">Still needed: {missing.join(", ")}.</p>}
      <div className="mt-3 flex justify-end"><Button type="button" variant="primary" disabled={missing.length > 0} onClick={() => !missing.length && onMap(map)}>Use this mapping</Button></div>
    </form>
  );
}
