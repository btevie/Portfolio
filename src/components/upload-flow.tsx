"use client";
import { gapText, OCR_MIN_CONFIDENCE, residualOf } from "@/lib/audit/reconcile-gate";
import { autoConfirmTotal } from "@/lib/extraction/auto-confirm";
import { keepForSession } from "@/lib/insights/session-files";
import type { RuleProposal } from "@/lib/extraction/ai/enrich";
import { SourceCheck } from "@/components/source-check";
import { sourceSnippet } from "@/lib/extraction/source-marks";
import { fieldProvenance, TIER_LABEL } from "@/lib/extraction/provenance";
import { notify } from "@/lib/toast";
import { pushBack } from "@/lib/push-back";
import { blendedPct, encouragement } from "@/lib/progress";
import { ScanSweep } from "@/components/scan-sweep";
import { invoiceExposure, isOpen } from "@/lib/data/selectors";
import { holdOf } from "@/lib/audit/reconcile-gate";
import { D, formatMoney } from "@/lib/audit/money";
import { ImportDiffBanner } from "@/components/import-diff-banner";
import type { AppState } from "@/lib/types";
import { downloadBlob, openFileInTab } from "@/lib/download";
import { useUrlParam } from "@/lib/url-state";
import { celebrate, haptic } from "@/lib/celebrate";
import { catchMoment } from "@/lib/catch-kinds";
import { useRouter, useSearchParams } from "next/navigation";
import { PasteButton } from "@/components/paste-button";
import { IntakeCard } from "@/components/intake-card";
import { intakeTab } from "@/lib/intake";
import { useEmailIntake } from "@/components/bills-by-email";
import { PastePreview } from "@/components/paste-preview";
import { taxBasisCheck } from "@/lib/extraction/multi-invoice";
import { useSessionDraft } from "@/lib/use-session-draft";
import { onResume, trackWork } from "@/lib/app-lifecycle";
import { vaultEnabled } from "@/lib/data/vault-session";
import { claimAbandonedIntake, keepIntake } from "@/lib/ingest/intake-keep";
import { splitBills } from "@/lib/extraction/split";
import { shrinkIfHuge } from "@/lib/extraction/shrink-image";
import { PhoneLink } from "@/components/phone-link";
import { applyVendorMemory } from "@/lib/extraction/vendor-memory";
import { layoutAdvisories } from "@/lib/extraction/reissue-signals";
import Link from "next/link";
import { useCallback, useMemo, useState, useEffect, useRef } from "react";
import { subscribe, takePending, type Dropped } from "@/lib/drop-inbox";
import { createBatchGuard } from "@/lib/ingest/batch-guard";
import { expandBundle } from "@/lib/ingest/expand";
import { prepareBatch } from "@/lib/ingest/prepare";
import { explain, type FixAction } from "@/lib/ingest/problems";
import { INTAKE_STEPS, stepStates } from "@/lib/ingest/stages";
import { routeDrop } from "@/lib/drop-route";
import { INTAKE_ACCEPT } from "@/lib/ingest/convert";
import { handOverStatement } from "@/lib/ingest/statement-handoff";
import { alreadyRecorded, matchReply, replyEvent, type Mail } from "@/lib/ingest/reply-link";
import { today } from "@/lib/data/selectors";
import { AnimatePresence, motion } from "framer-motion";
import { cn } from "@/lib/cn";
import { reviewReconcile } from "@/lib/extraction/reconcile";
import { Camera, AlertCircle, Check, CheckCircle2, Download, Eye, FileImage, FileSpreadsheet, FileText, HeartPulse, LoaderCircle, RefreshCw, ShieldCheck, X, ClipboardPaste, ArrowRight, Pencil } from "lucide-react";
import { useAudited } from "@/lib/data/hooks";
import { effectiveClassification } from "@/lib/data/selectors";
import { isSimulated } from "@/lib/evidence";
import { isValidDecimal } from "@/lib/audit/money";
import { amountOrRaw, localISODate } from "@/lib/parse-guards";
import { Owl } from "@/components/ui/owl";
import { ShimmerText } from "@/components/ui/fx";
import { otherReading, readTypedDate, spelledDate, type TypedDate } from "@/lib/date-reading";
import { CURRENCIES, currencyName, isCurrency } from "@/lib/currencies";
import { actions, getSnapshotState, useAppState, isFull } from "@/lib/data/store";
import { buildInvoice } from "@/lib/extraction/build";
import { extractInvoice, splitPdfInvoices } from "@/lib/extraction";
import { CSV_TEMPLATE, isExampleText, MESSY_EXAMPLES, SAMPLE_TEXT } from "@/lib/extraction/parsers";
import { analyzeCsvOffThread } from "@/lib/compute-offthread";
import { CSV_FIELDS, datedText, readDateOrder, rememberDateOrder, mappedText, missingRequired, neededKeys, rememberMapping, splitInvoices, type CsvAnalysis, type CsvMap, type DateOrder } from "@/lib/extraction/csv-map";
import { confirmedOf, MAX_FILES, MAX_FILE_BYTES, MAX_TEXT_CHARS, type ExtractedInvoice, type FieldKey, MAX_DESC_CHARS } from "@/lib/extraction/types";
import { sniffFile, validateFile } from "@/lib/extraction/validate";
import { RULES } from "@/lib/audit/engine";
import { newId } from "@/lib/ids";
import { Button, Card, ClassBadge, Field, fieldClass, Modal, PageHeader, Pill, SectionHeader, SPRING } from "@/components/ui";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { SelectMenu } from "@/components/ui/select-menu";
import { KNOWN_UTILITIES, suggestVendor } from "@/lib/extraction/vendor-suggest";
import { checkLine } from "@/lib/extraction/line-repair";
import { lineProofs } from "@/lib/extraction/line-provenance";
import { detectColumnSwaps } from "@/lib/audit/row-verify";
import { sha256Hex } from "@/lib/state-ledger";
import { crossFoot, fieldKey, nextUncertain, TAG_LABEL, type FieldTag, type Repair } from "@/lib/extraction/cross-foot";
import { useStill } from "@/lib/use-still";
import { bytesFingerprint, findImportDupe, textFingerprint, type DupeChoice, type ImportDupe } from "@/lib/import-dupes";

type ReviewDraft = { v: { vendorName: string; number: string; date: string; dueDate: string; currency: ExtractedInvoice["currency"]; total: string }; rows: ExtractedInvoice["lines"]; medical: boolean };
const REVIEW_KEYS = ["vendorName", "number", "date", "dueDate", "currency", "total"] as const;
const isStr = (x: unknown, max = 400): x is string => typeof x === "string" && x.length <= max;
/** A saved review edit is untrusted text: it comes back only when every field has the right shape. */
const isReviewDraft = (x: unknown): x is ReviewDraft => {
  const d = x as Partial<ReviewDraft> | null;
  return !!d && typeof d === "object" && !!d.v && REVIEW_KEYS.every((k) => isStr((d.v as Record<string, unknown>)[k])) && isCurrency((d.v as ReviewDraft["v"]).currency) && typeof d.medical === "boolean"
    && Array.isArray(d.rows) && d.rows.length <= 500 && d.rows.every((l) => !!l && isStr(l.description, 200) && isStr(l.quantity, 40) && isStr(l.unitPrice, 40) && isStr(l.total, 40) && (l.kind === "item" || l.kind === "fee"));
};
const isPasteDraft = (x: unknown): x is { text: string } => !!x && typeof x === "object" && typeof (x as { text?: unknown }).text === "string" && (x as { text: string }).text.length <= 20_000;

/** Photos of the pages of one bill, read as one: the same limit as a scanned PDF. */
const MAX_PHOTO_PAGES = 5;
const IS_PHOTO = /\.(png|jpe?g|webp)$/i;
type JobState = "ready" | "invalid" | "running" | "review" | "done" | "failed" | "mapping" | "duplicate" | "skipped" | "linked" | "cancelled";
interface Job {
  id: string; name: string; size?: number; type?: string; file?: File; text?: string;
  /** The file as the person added it, kept in this tab only (never saved or sent) so it can be viewed and downloaded next to its result. */
  blob?: Blob;
  /** Further photos of the same bill, after `file`. */
  pages?: File[];
  /** Read notes carried over from the step that made this job (one invoice out of a multi-invoice PDF), and whether the total must be confirmed. */
  readNotes?: string[]; confirmTotal?: boolean;
  /** CSV text of one invoice split off a multi-invoice sheet. */
  csvText?: string;
  /** Dropped as a medical bill or insurer statement: it is always confirmed by the person before it is saved. */
  medical?: boolean;
  /** How far along: 0 Reading, 1 Parsing, 2 Checking, 3 Done (see INTAKE_STEPS). */
  step?: number;
  /** A placeholder shown while a drop is being opened (ZIPs unpacked, emails opened, pictures converted). It is replaced by the real rows. */
  intake?: string;
  state: JobState; progress: number; stage: string; error?: string; extracted?: ExtractedInvoice; invoiceId?: string; csv?: CsvAnalysis;
  /** Fingerprint of the file or text, kept so the same bill added again can be noticed. */
  sha?: string;
  /** Set when this bill repeats one already saved: the person decides before anything is stored. */
  dupe?: ImportDupe;
  /** Rates or a renewal date the local AI proposed from the bill's text. Each needs the person's yes before it is saved. */
  proposals?: RuleProposal[];
}

const STAGES = [
  { at: 12, label: "Reading" }, { at: 40, label: "Parsing" }, { at: 75, label: "Checking" },
];

function downloadCsvTemplate() {
  downloadBlob(CSV_TEMPLATE, "overbill-invoice-template.csv", "text/csv");
}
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
  const done = count(["done"]), working = count(["running"]), waiting = count(["ready"]), review = count(["review", "mapping", "duplicate"]), bad = count(["failed", "invalid"]), repeats = count(["skipped", "linked"]);
  const parts = [done && `${done} checked`, working && `${working} reading`, waiting && `${waiting} waiting`, review && `${review} need${review === 1 ? "s" : ""} your confirmation`, repeats && `${repeats} repeat${repeats === 1 ? "" : "s"} not added`, bad && `${bad} couldn't be read`].filter(Boolean) as string[];
  return { title: `${n} file${n === 1 ? "" : "s"} added`, detail: parts.join(", ") };
}

export function UploadFlow() {
  const state = useAppState();
  const [jobs, setJobs] = useState<Job[]>([]);
  // The workspace as it was when this batch began, so "What changed" can compare with it once every file is finished.
  const [before, setBefore] = useState<AppState | null>(null);
  if (jobs.length && !before) setBefore(state);
  if (!jobs.length && before) setBefore(null);
  // Links like /invoices/new?example=1 open the paste box with one of the messy examples filled in.
  const exampleParam = useSearchParams().get("example"); // null when absent: Number(null) would wrongly be 0
  const example = exampleParam === null ? undefined : MESSY_EXAMPLES[Number(exampleParam)];
  const wantsRun = useSearchParams().get("run") === "1";
  const [tab, setTab] = useUrlParam<"files" | "text">("tab", ["files", "text"], example ? "text" : "files");
  const [text, setText] = useState(example?.text ?? "");
  const [pasted, setPasted] = useState(false);
  // A reload or crash keeps what was typed (this tab only, never sent anywhere); an example link wins over an old draft.
  const draftValue = useMemo(() => ({ text }), [text]);
  useSessionDraft("paste", draftValue, isPasteDraft, (d) => { if (!example && d.text) setText(d.text); }, (d) => !d.text.trim());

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
  }, [setTab]);
  const [notice, setNotice] = useState("");
  const router = useRouter();
  const [statements, setStatements] = useState<{ name: string; csv: string; rows: number }[]>([]);
  const [busy, setBusy] = useState(false);
  // Overlapping runs (a paste during a batch) must not clear "busy" early, and a job is only ever read once.
  const active = useRef(0);
  const claimed = useRef(new Set<string>());
  const queue = useRef(0); // bumped by "cancel all", so a loop that is working through files does not start the next one
  const reserved = useRef(0); // room taken by drops that are still being prepared
  const jobsNow = useRef<Job[]>([]);
  useEffect(() => { jobsNow.current = jobs; }, [jobs]);
  const autoRun = useRef(false); // set when files should be read the moment they are in, without pressing the button
  const releases = useRef<(() => void)[]>([]); // tells the app a read is in flight, so it never reloads the page under it
  const begin = () => { active.current += 1; releases.current.push(trackWork()); setBusy(true); };
  const end = () => { active.current = Math.max(0, active.current - 1); releases.current.pop()?.(); if (active.current === 0) setBusy(false); };
  useEffect(() => () => { releases.current.splice(0).forEach((r) => r()); }, []);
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
  type Unpacked = { files: File[]; notes: string[]; texts: { name: string; text: string }[]; rejected: { name: string; reason: string }[]; cancelled?: boolean };
  async function unpack(list: File[], signal?: AbortSignal): Promise<Unpacked> {
    if (list.every((f) => asBill.current.has(f))) return { files: list, notes: [], texts: [], rejected: [] };
    // Native bill files go straight on; everything else (spreadsheets, bank files, documents, pictures from a camera, emails, ZIPs) is opened on this device first.
    if (list.every((f) => /\.(pdf|csv|xml|png|jpe?g|webp)$/i.test(f.name))) return { files: list, notes: [], texts: [], rejected: [] };
    const x = await expandBundle(list, { signal, guard: createBatchGuard({ onPause: setNotice }), onProgress: (p) => setNotice(p.done < p.total ? `Opening ${Math.min(p.done + 1, p.total)} of ${p.total}: ${p.name}` : "") });
    if (x.cancelled) return { files: [], notes: [], texts: [], rejected: [], cancelled: true };
    const files = [...x.files], notes = [...x.notes];
    if (x.statements.length) setStatements((p) => [...p, ...x.statements]);
    for (const { name, mail, file, taken } of x.mails) {
      try { // a mail that cannot be matched to a case is simply checked as a bill: it never stops the rest
        const s = getSnapshotState();
        const hit = mail.billLines?.length ? null : matchReply(mail, s.recovery, s.invoices);
        if (!hit || (taken && !hit.strong)) { if (!taken) files.push(file); continue; }
        if (hit.strong) { const err = record(hit.record.id, mail); notes.push(err ? `${name}: ${err}` : `${name}: added as a reply to "${hit.record.title}" (${hit.why}).`); }
        else setSuggested((p) => [...p, { name, mail, file, id: hit.record.id, title: hit.record.title, why: hit.why }]);
      } catch { if (!taken) files.push(file); }
    }
    return { files, notes, texts: x.texts, rejected: x.rejected };
  }

  // Each drop gets its own stop button: the drop is opened one file at a time, so stopping takes effect between files.
  const intakes = useRef(new Map<string, AbortController>());
  function stopIntake(batch: string) {
    intakes.current.get(batch)?.abort();
    setJobs((js) => js.filter((j) => j.intake !== batch));
  }

  async function addFiles(list: FileList | File[], opts: { auto?: boolean; medical?: boolean; total?: number; hold?: boolean } = {}) {
    const dropped = Array.from(list);
    if (!dropped.length) return;
    const medical = Boolean(opts.medical); // belongs to this drop's jobs: a later drop must not change it
    // More files while a batch is running, or after one finished: carry straight on, no second button to press.
    const auto = !opts.hold && (opts.auto || busy || jobs.some((j) => j.state === "done") || ((opts.total ?? dropped.length) === 1 && jobs.length === 0)); // one bill needs no second button; several wait, so the list can be pruned first
    const batch = newId();
    const ac = new AbortController();
    intakes.current.set(batch, ac);
    // Every dropped file shows up at once, "Reading", so nothing looks frozen while ZIPs are opened or photos are made smaller.
    const marks: Job[] = dropped.slice(0, 100).map((f, n) => ({ id: `${batch}:${n}`, intake: batch, name: f.name, size: f.size, state: "running", step: 0, progress: 3, stage: INTAKE_STEPS[0] }) as Job);
    setJobs((js) => [...js, ...marks]);
    let kept: string[] = []; // what opening the drop already did, such as a reply filed on a case
    let held = 0;
    const opened = trackWork(); // unpacking and preparing count as work in flight too
    const stopped = () => { setJobs((js) => js.filter((j) => j.intake !== batch)); setNotice(kept.length ? `Stopped. No bills from that drop were added. Already done: ${kept.join(" ")}` : "Stopped. Nothing from that drop was added."); };
    try {
      const { files: incoming, notes, texts, rejected, cancelled } = await unpack(dropped, ac.signal);
      kept = notes.filter((n) => n.includes(": added as a reply to "));
      if (cancelled || ac.signal.aborted) return stopped();
      const room = MAX_FILES - jobsNow.current.filter((j) => !j.intake).length - reserved.current;
      held = Math.min(incoming.length, Math.max(room, 0));
      reserved.current += held;
      if (incoming.length > room) notes.unshift(`You can check up to ${MAX_FILES} files at once; ${incoming.length - Math.max(room, 0)} were skipped.`);
      setNotice(notes.join(" "));
      // Each file is judged on its own, so one that cannot be opened never stops the rest of the drop.
      const prepared = await prepareBatch(incoming.slice(0, Math.max(room, 0)), { shrink: shrinkIfHuge, validate: validateFile, sniff: sniffFile, maxBytes: MAX_FILE_BYTES });
      if (ac.signal.aborted) return stopped();
      const next: Job[] = prepared.map((pr) => ({ id: newId(), name: pr.file.name, size: pr.file.size, type: pr.file.type, file: pr.file, blob: pr.file, state: pr.error ? "invalid" : "ready", medical, progress: 0, stage: "", error: pr.error ?? undefined }) as Job);
      const shrunk = prepared.filter((pr) => pr.shrunk).length;
      // Documents read to text become bills like pasted text (one text may hold several bills); a file that could not be read is listed with the reason.
      const readDocs: Job[] = texts.flatMap((t) => { const bills = splitBills(t.text); return bills.map((b, n) => ({ id: newId(), name: bills.length > 1 ? `${t.name} · bill ${n + 1} of ${bills.length}` : t.name, text: b, blob: new Blob([b], { type: "text/plain" }), type: "text/plain", state: "ready", medical, progress: 0, stage: "" }) as Job); });
      const docRoom = Math.max(0, room - next.length), fromDocs = readDocs.slice(0, docRoom);
      if (readDocs.length > docRoom) { notes.unshift(`You can check up to ${MAX_FILES} files at once; ${readDocs.length - docRoom} bills from documents were skipped.`); setNotice(notes.join(" ")); }
      const failed: Job[] = rejected.map((r) => ({ id: newId(), name: r.name, state: "invalid", progress: 0, stage: "", error: r.reason }) as Job);
      // Asked for only now that there is something to read: a drop of nothing but unreadable files must not start a later, unrelated batch.
      if (auto && (next.some((j) => j.state === "ready") || fromDocs.length)) autoRun.current = true;
      setJobs((js) => [...js.filter((j) => j.intake !== batch), ...next, ...fromDocs, ...failed]);
      if (shrunk) setNotice([...notes, `${shrunk} large photo${shrunk === 1 ? " was" : "s were"} made smaller on this device so it can be read. Nothing was uploaded.`].join(" "));
    } catch (e) {
      setJobs((js) => js.filter((j) => j.intake !== batch));
      setNotice(`That drop could not be opened${e instanceof Error && e.message ? ` (${e.message.slice(0, 120)})` : ""}. ${kept.length ? `No bills were added. Already done: ${kept.join(" ")}` : "Nothing was added."} Try the files one at a time.`);
    } finally { opened(); reserved.current -= held; intakes.current.delete(batch); }
  }

  /** Taking a row off the list can be undone from the toast: nothing is lost by a slip of the thumb. */
  function remove(id: string) {
    const at = jobs.findIndex((j) => j.id === id);
    const gone = jobs[at];
    setJobs((js) => js.filter((j) => j.id !== id));
    if (gone && gone.state !== "done") notify({ message: `Removed ${gone.name}`, actionLabel: "Undo", restore: () => setJobs((js) => (js.some((j) => j.id === gone.id) ? js : [...js.slice(0, at), gone, ...js.slice(at)])) });
  }

  /** The person's answer to "you already have this": skip it, remember it as a re-sent copy of the saved bill, or keep both. */
  function resolveDupe(job: Job, choice: DupeChoice) {
    if (choice === "keep") { if (job.extracted) { begin(); process(job, job.extracted, undefined, "keep").finally(end); } return; }
    if (choice === "link" && job.dupe) actions.linkResend(job.dupe.match.id, { on: today(), file: job.name.slice(0, 200), ...(job.sha ? { sha256: job.sha } : {}), ...(job.dupe.linkAs === "revision" ? { revisedTotal: job.dupe.incomingTotal } : {}) }, job.dupe.kind === "same-file" ? job.extracted : undefined);
    patch(job.id, { state: choice === "link" ? "linked" : "skipped", progress: 100, stage: "", extracted: undefined, file: undefined });
  }

  /** After a failure: run the same file or text again, without adding it a second time. */
  function retry(job: Job) {
    const source = job.file ?? (job.blob instanceof File ? job.blob : undefined);
    if (!source && job.text === undefined && job.csvText === undefined) return;
    claimed.current.delete(job.id);
    const again: Job = { ...job, file: source, state: "ready", progress: 0, stage: "", error: undefined };
    setJobs((js) => js.map((j) => (j.id === job.id ? again : j)));
    begin();
    process(again).finally(end);
  }

  // A run belongs to one token. Cancelling drops the token, so a run that is still busy can no longer show or save anything.
  const runs = useRef(new Map<string, symbol>());
  const stops = useRef(new Map<string, () => void>());
  async function process(job: Job, override?: ExtractedInvoice, csvText?: string, choice?: DupeChoice) {
    if (override === undefined && csvText === undefined) { if (claimed.current.has(job.id)) return; claimed.current.add(job.id); }
    const token = Symbol(job.id);
    runs.current.set(job.id, token);
    let stop = () => {};
    const stopped = new Promise<void>((res) => { stop = res; });
    stops.current.set(job.id, stop);
    const tracked = trackWork();
    try { await Promise.race([run(job, token, override, csvText, choice), stopped]); }
    finally { tracked(); if (stops.current.get(job.id) === stop) stops.current.delete(job.id); }
  }

  /** Stops one file at once. The reader may still be busy for a moment, but nothing it finds is shown or saved, and Try again starts it fresh. */
  function cancel(job: Job) {
    runs.current.delete(job.id); claimed.current.delete(job.id);
    stops.current.get(job.id)?.(); stops.current.delete(job.id);
    patch(job.id, { state: "cancelled", step: 0, progress: 0, stage: "", error: undefined });
  }
  function cancelAll() { queue.current += 1; for (const j of jobs) { if (j.intake) stopIntake(j.intake); else if (j.state === "running") cancel(j); } }

  // The app was put away mid-read (another app, a call, the lock screen). The system may have stopped the reader for good, and a promise it
  // was waiting on never answers. A read that has not moved a few seconds after coming back is started again from the file still held here.
  const resumeRef = useRef<(away: number) => void>(() => {});
  useEffect(() => { resumeRef.current = (away) => {
    if (away < 3000) return;
    const seen = new Map(jobsNow.current.filter((j) => j.state === "running" && !j.intake).map((j) => [j.id, j.progress]));
    if (!seen.size) return;
    setTimeout(() => {
      for (const j of jobsNow.current) {
        if (j.state !== "running" || j.intake || seen.get(j.id) !== j.progress) continue;
        if (j.file ?? (j.blob instanceof File ? j.blob : undefined) ?? j.csvText ?? j.text) { cancel(j); retry({ ...j, state: "ready" }); } else patch(j.id, { state: "failed", error: "Reading was interrupted when the app was put away. Add the file again." });
      }
    }, 8000);
  }; });
  useEffect(() => onResume((away) => resumeRef.current(away)), []);

  // Files waiting or being read are copied into this browser's database, so if the system closes the app (a call, a long stay in the background)
  // they are picked up again on the next start. Not with the lock on: nothing readable is left on disk then. Gone once they are done, and on erase.
  const kept = useRef("");
  useEffect(() => {
    // One bill cut out of a PDF or sheet keeps only its own text: its `blob` is still the whole file.
    const open = jobs.filter((j) => ["ready", "running", "review", "mapping", "duplicate"].includes(j.state))
      .map((j) => ({ j, file: j.text !== undefined || j.csvText !== undefined ? undefined : j.file ?? (j.blob instanceof File ? j.blob : undefined) }))
      .filter((x) => x.file || x.j.text !== undefined || x.j.csvText !== undefined).slice(0, MAX_FILES);
    // While a drop is still being opened its rows hold nothing yet: the record already saved must stay.
    if (!open.length && jobs.some((j) => j.intake)) return;
    const sig = vaultEnabled() ? "" : open.map((x) => `${x.j.id}:${x.j.pages?.length ?? 0}`).join(",");
    if (sig === kept.current) return;
    kept.current = sig;
    const bills = !sig ? [] : open.map(({ j, file }) => (file
      ? { name: j.pages ? file.name : j.name, type: file.type, blob: file, medical: Boolean(j.medical), ...(j.pages ? { pages: j.pages } : {}) }
      : { name: j.name, type: j.csvText !== undefined ? "text/csv" : "text/plain", text: j.text, csvText: j.csvText, medical: Boolean(j.medical), readNotes: j.readNotes, confirmTotal: j.confirmTotal }));
    void keepIntake(bills).catch(() => { kept.current = ""; /* no room or no database: tried again on the next change */ });
  }, [jobs]);
  const picked = useRef(false);
  useEffect(() => {
    if (picked.current) return;
    picked.current = true;
    void (async () => {
      if (vaultEnabled()) return;
      const found = await claimAbandonedIntake().catch(() => []); // storage blocked: there is nothing to bring back
      if (!found.length) return;
      // A joined bill comes back with all its pages, each as a photo to be joined again. Medical bills keep that mark, so they are still confirmed by hand.
      const restored = found.flatMap((f) => [
        ...(f.blob ? [{ medical: f.medical === true, file: new File([f.blob], f.name.slice(0, 200), { type: f.type }) }] : []),
        ...(f.pages ?? []).map((file) => ({ medical: f.medical === true, file })),
      ]);
      const names = [...restored.map((r) => r.file.name), ...found.filter((f) => !f.blob).map((f) => f.name)];
      setNotice(`Overbill was closed before ${names.length === 1 ? "this bill was" : "these bills were"} checked. ${names.length === 1 ? "It is" : "They are"} back in the list: ${names.slice(0, 5).join(", ")}${names.length > 5 ? ` and ${names.length - 5} more` : ""}.`);
      for (const medical of [false, true]) { const group = restored.filter((r) => r.medical === medical).map((r) => r.file); if (group.length) void addFiles(group, { medical, total: restored.length }); }
      // Bills that were text (pasted, or cut out of a longer file) come back as they were, and are read one after another.
      const texts: Job[] = found.filter((f) => !f.blob).map((f) => { const body = f.csvText ?? f.text ?? ""; return { id: newId(), name: f.name, text: f.csvText === undefined ? f.text : undefined, csvText: f.csvText, blob: new Blob([body], { type: f.type }), type: f.type, medical: f.medical === true, readNotes: f.readNotes, confirmTotal: f.confirmTotal, state: "ready", progress: 0, stage: "" }; });
      if (texts.length) { setJobs((js) => [...js, ...texts]); begin(); const q = queue.current; void (async () => { for (const j of texts) { if (queue.current !== q) break; await process(j); } })().finally(end); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Extract → (optional human review) → store. The File reference is dropped as soon as processing finishes or needs review. */
  async function run(job: Job, token: symbol, override?: ExtractedInvoice, csvText?: string, choice?: DupeChoice) {
    // Once the person cancels, whatever this run was still doing is thrown away: nothing is shown or saved from it.
    const alive = () => runs.current.get(job.id) === token;
    const upd = (id: string, p: Partial<Job>) => { if (alive()) patch(id, p); };
    upd(job.id, { state: "running", error: undefined, progress: 4, stage: STAGES[0].label, step: override ? 2 : 0 });
    // The checks run on this device and can finish in a blink. Each stage stays on screen long enough to be seen, so the work is visible and the result is easier to trust. Nothing here pretends: every stage is really run.
    // eslint-disable-next-line react-hooks/purity -- runs from an event handler, not during render
    const t0 = Date.now();
    const hold = (since: number, ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms - (Date.now() - since))));
    try {
      // The fingerprint is taken once, before the file is let go, so a repeat of this exact file can be recognised later.
      let sha: string | null = job.sha ?? null;
      if (!sha) {
        sha = job.text !== undefined ? textFingerprint(job.text) : job.file ? await bytesFingerprint(await job.file.arrayBuffer()) : null;
        if (sha) upd(job.id, { sha });
      }
      let extracted = override;
      // One PDF can hold several invoices: each is checked on its own, so none is read as part of another.
      let pdfData: ArrayBuffer | undefined;
      if (!extracted && job.file && /\.pdf$/i.test(job.name)) {
        pdfData = await job.file.arrayBuffer();
        const parts = await splitPdfInvoices(pdfData);
        if (parts) {
          if (!alive()) return;
          const made: Job[] = parts.map((p) => ({ id: newId(), name: `${job.name} · ${p.label}`, text: p.text, blob: job.blob ?? new Blob([p.text], { type: "text/plain" }), type: job.blob ? job.type : "text/plain", state: "ready", medical: job.medical, progress: 0, stage: "", readNotes: p.notes, confirmTotal: p.incomplete }));
          setJobs((js) => { const at = js.findIndex((j) => j.id === job.id); return at < 0 ? [...js, ...made] : [...js.slice(0, at), ...made, ...js.slice(at + 1)]; });
          notify({ message: `${job.name} holds ${parts.length} invoices. Each is checked on its own.` });
          const q = queue.current;
          for (const m of made) { if (queue.current !== q) break; await process(m); }
          return;
        }
      }
      if (!extracted) {
        let fileText = csvText ?? job.csvText ?? (job.file && job.name.toLowerCase().endsWith(".csv") ? await job.file.text() : undefined);
        let mapped = csvText !== undefined && job.csvText === undefined; // text that came out of the column-mapping step; a group already split off is not split again
        if (fileText !== undefined && csvText === undefined && job.csvText === undefined) {
          // Column names that are not Overbill's own need the user's confirmation before anything is read from them.
          const a = await analyzeCsvOffThread(fileText);
          const answered = a.dates && readDateOrder(a.dates.layout);
          if (a.dates && answered) a.text = datedText(a, a.map, a.dates.columns, answered);
          else if (a.status === "confirm") { upd(job.id, { state: "mapping", progress: 0, stage: "", csv: a, file: undefined }); return; }
          fileText = a.text;
          mapped = a.basis !== "exact";
        }
        // A sheet that lists several invoices (one per row, or grouped by invoice number) is checked as one invoice each.
        if (fileText !== undefined && mapped) {
          const groups = splitInvoices(fileText);
          if (groups.length === 1) fileText = groups[0].csv;
          if (groups.length > 1) {
            if (!alive()) return;
            const made: Job[] = groups.map((g) => ({ id: newId(), name: `${job.name.replace(/\.csv$/i, "")} · ${g.label}.csv`, text: undefined, csvText: g.csv, blob: new Blob([g.csv], { type: "text/csv" }), type: "text/csv", state: "ready", medical: job.medical, progress: 0, stage: "" }));
            setJobs((js) => { const at = js.findIndex((j) => j.id === job.id); return at < 0 ? [...js, ...made] : [...js.slice(0, at), ...made, ...js.slice(at + 1)]; });
            notify({ message: `${job.name} lists ${groups.length} invoices. Each is checked on its own.` });
            const q = queue.current;
            for (const m of made) { if (queue.current !== q) break; await process(m); }
            return;
          }
        }
        const xmlText = job.file && /\.xml$/i.test(job.name) ? await job.file.text() : undefined; // structured e-invoice: read exactly, never sent to an AI reader
        const fileData = pdfData ?? (job.file && /\.(pdf|eml|png|jpe?g|webp)$/i.test(job.file.name) ? await job.file.arrayBuffer() : undefined);
        upd(job.id, { progress: STAGES[1].at, stage: STAGES[1].label, step: 1 });
        if (!extracted) {
          // Photos and scans report how far the text reader has got, so the bar moves instead of sitting still.
          const onOcr = (e: Event) => { const d = (e as CustomEvent<{ fraction: number; stage: string }>).detail; upd(job.id, { progress: Math.round(12 + d.fraction * 33), stage: d.stage }); };
          window.addEventListener("overbill:ocr-progress", onOcr);
          try { extracted = await extractInvoice(job.text !== undefined ? { kind: "text", text: job.text } : { kind: "file", name: job.pages && job.file ? job.file.name : job.name, type: job.type ?? "", size: job.size ?? 0, text: fileText ?? xmlText, data: fileData, ...(job.pages ? { more: await Promise.all(job.pages.map(async (p) => ({ name: p.name, data: await p.arrayBuffer() }))) } : {}) }, { defaultCurrency: state.settings.currency, medical: job.medical }); } finally { window.removeEventListener("overbill:ocr-progress", onOcr); }
        }
        if (job.readNotes?.length || job.confirmTotal) extracted = { ...extracted, notes: [...new Set([...(job.readNotes ?? []), ...(extracted.notes ?? [])])], ...(job.confirmTotal ? { lowConfidence: [...new Set([...extracted.lowConfidence, "total" as const])] } : {}) };
        extracted = applyVendorMemory(extracted, getSnapshotState());
        const advisories = [...(extracted.advisories ?? []), ...layoutAdvisories(extracted, getSnapshotState().invoices)];
        if (!alive()) return;
        if (advisories.length) { extracted = { ...extracted, advisories }; notify({ message: `${job.name}: ${advisories[0]}` }); }
        if (job.medical && !extracted.medical) extracted = { ...extracted, medical: true }; // dropped as a medical bill or insurer statement
        // A medical bill is always confirmed by the person first: a misread figure here costs the most.
        if (extracted.medical) extracted = { ...extracted, lowConfidence: [...new Set([...extracted.lowConfidence, "vendorName", "date", "total"])] as ExtractedInvoice["lowConfidence"] };
        // A scanned name that is close to, but not exactly, a vendor you already have (or a common utility) is probably a misread: ask instead of saving it.
        if (suggestVendor(extracted.vendorName, [...getSnapshotState().vendors.flatMap((x) => [x.name, ...(x.aliases ?? [])]), ...KNOWN_UTILITIES]) && !extracted.lowConfidence.includes("vendorName")) extracted = { ...extracted, lowConfidence: [...extracted.lowConfidence, "vendorName"] };
        // Nothing left to check by eye: the total is in the text and the lines add up to it to the cent.
        if (!job.confirmTotal && !job.readNotes?.length) extracted = autoConfirmTotal(extracted, extracted.rawText ?? job.text ?? fileText);
        // The one-tap example on the empty dashboard goes straight to its result: it is our own made-up bill, so there is nothing of the person's to confirm.
        if (wantsRun && job.text !== undefined && isExampleText(job.text)) extracted = { ...extracted, lowConfidence: [] };
        if (extracted.lowConfidence.length) { upd(job.id, { state: "review", step: 2, progress: 45, stage: "Needs your confirmation", extracted, file: undefined }); return; }
      }
      if (!alive()) return;
      await hold(t0, 900);
      if (!alive()) return;
      // eslint-disable-next-line react-hooks/purity -- runs from an event handler, not during render
      const t1 = Date.now();
      upd(job.id, { step: 2, progress: STAGES[2].at, stage: STAGES[2].label });
      await hold(t1, 900);
      if (!alive()) return;
      // Built from the saved state with nothing awaited before the save, so two bills from one new vendor cannot each create it.
      const built = buildInvoice(extracted, getSnapshotState(), undefined, job.name);
      const { newVendor } = built;
      // A made-up example is sample data, never one of the person's own bills: it stays out of their totals and "Remove sample data" takes it away.
      const example = job.text !== undefined && isExampleText(job.text) && !extracted.changed;
      const invoice = { ...built.invoice, ...(sha ? { sourceSha256: sha } : {}), ...(example ? { source: "demo" as const } : {}) };
      // The same bill arriving twice is the person's call, never a silent second record. Nothing is awaited between this check and the save.
      if (choice !== "keep") {
        const dupe = findImportDupe(invoice, getSnapshotState().invoices, sha);
        if (dupe && example) { upd(job.id, { state: "done", progress: 100, stage: "", invoiceId: dupe.match.id, extracted: undefined, file: undefined }); return; } // tried before: show that result again
        if (dupe) { upd(job.id, { state: "duplicate", progress: 100, stage: "Already saved?", dupe, extracted, file: undefined }); return; }
      }
      if (isFull(getSnapshotState(), 1, newVendor ? 1 : 0)) { upd(job.id, { state: "failed", progress: 100, stage: "", error: "Overbill is full (5,000 bills or 1,000 vendors). Delete old bills, then try again. Nothing was added.", extracted, file: undefined }); return; }
      actions.addInvoices([invoice], newVendor ? [newVendor] : []);
      // Kept in memory for this tab only, so the flagged lines can be shown on the bill itself. Never stored.
      if (job.blob instanceof File && /\.(pdf|png|jpe?g|webp)$/i.test(job.blob.name)) keepForSession(invoice.id, job.blob);
      // A contract end date printed on the bill becomes the vendor's renewal date, unless the person already set one.
      if (extracted.contractEnd && extracted.contractEnd >= localISODate()) { const v = getSnapshotState().vendors.find((x) => x.id === invoice.vendorId); if (v && !v.contract?.renewalDate) actions.updateVendor(v.id, { contract: { ...v.contract, renewalDate: extracted.contractEnd } }); }
      upd(job.id, { state: "done", step: 3, progress: 100, stage: "Done", invoiceId: invoice.id, file: undefined, extracted: undefined, proposals: extracted.ruleProposals });
    } catch (e) {
      if (!alive()) return;
      haptic([40, 60, 40]); // a short double buzz: this one did not work
      upd(job.id, { state: "failed", progress: 0, stage: "", file: undefined, error: e instanceof Error ? e.message : "Something went wrong reading this invoice." });
    }
  }

  async function runAll() {
    begin();
    const q = queue.current;
    try { for (const j of jobs.filter((x) => x.state === "ready")) { if (queue.current !== q) break; await process(j); } } finally { end(); }
  }

  function addText() {
    const t = text.trim();
    if (!t) return;
    if (t.length > MAX_TEXT_CHARS) { setNotice(`Pasted text is longer than ${MAX_TEXT_CHARS.toLocaleString()} characters.`); return; }
    if (addBills(t)) setText("");
  }

  /** Text from any source. False (with the reason shown) when there is nothing in it to check. */
  function addBills(t: string, medical = false): boolean {
    // No digit at all means no amounts to check. Say what to add instead of running a check that cannot work.
    if (!/\d/.test(t)) { setNotice("There are no amounts in that text yet. Add the vendor, one or two lines with prices and the total, or tap Try a sample bill to see the format."); return false; }
    // One paste may hold several bills (divider lines, or "Vendor:" repeated): check each as its own invoice.
    const bills = splitBills(t);
    const made: Job[] = bills.map((b, n) => ({ id: newId(), name: bills.length > 1 ? `Pasted bill ${n + 1} of ${bills.length}` : "Pasted invoice text", text: b, blob: new Blob([b], { type: "text/plain" }), type: "text/plain", state: "ready", medical, progress: 0, stage: "" }));
    setJobs((js) => [...js, ...made]);
    begin();
    const q = queue.current;
    (async () => { for (const j of made) { if (queue.current !== q) break; await process(j); } })().finally(end);
    return true;
  }

  // An example chip on the empty dashboard is a request to see a check, not to fill in a box: run it on arrival, once.
  const ranExample = useRef(false);
  useEffect(() => {
    if (!wantsRun || !example || ranExample.current) return;
    const t = setTimeout(() => { ranExample.current = true; if (addBills(example.text)) setText(""); }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, [wantsRun, example]);

  const ready = jobs.filter((j) => j.state === "ready");
  const emailIntake = useEmailIntake();
  // Files shared into the installed app (see public/sw.js): read them once, then remove the waiting copy.
  const wantsShared = useSearchParams().get("shared") === "1";
  const addShared = useRef(addFiles); useEffect(() => { addShared.current = addFiles; });
  useEffect(() => {
    if (!wantsShared || !("caches" in window)) return;
    void (async () => {
      const box = await caches.open("overbill-shared");
      const files = await Promise.all((await box.keys()).map(async (k) => {
        try {
          const res = await box.match(k);
          if (!res) return null;
          const file = new File([await res.blob()], decodeURIComponent(res.headers.get("x-name") ?? "shared-bill"), { type: res.headers.get("content-type") ?? "" });
          return (await box.delete(k)) ? file : null; // already taken by an earlier run of this effect
        } catch { return null; } // one unreadable file stays waiting and does not hold up the others
      }));
      const got = files.filter((f): f is File => f !== null);
      // Held until the person presses the button: a shared file is never read into their bills on its own.
      if (got.length) await addShared.current(got, { hold: true });
    })();
  }, [wantsShared]);
  // Several photos waiting are often the pages of one bill, so they can be read together.
  const photos = ready.filter((j) => j.file && IS_PHOTO.test(j.name));
  const joinPhotos = () => {
    const [first, ...rest] = photos.slice(0, MAX_PHOTO_PAGES);
    const joined: Job = { ...first, id: newId(), name: `${first.name} and ${rest.length} more page${rest.length === 1 ? "" : "s"}`, pages: rest.map((j) => j.file!), medical: photos.some((j) => j.medical) };
    const used = new Set([first.id, ...rest.map((j) => j.id)]);
    setJobs((js) => [joined, ...js.filter((j) => !used.has(j.id))]);
    begin();
    process(joined).finally(end);
  };

  // Paste / drop from anywhere in the app lands here and is checked straight away.
  const intake = useRef<(d: Dropped) => void>(() => {});
  const handleDrop = (d: Dropped) => {
    if (d.files.length) { void addFiles(d.files, { auto: true, medical: d.medical }); return; }
    const t = d.text.trim();
    if (!t) return;
    if (t.length > MAX_TEXT_CHARS) { setNotice(`Pasted text is longer than ${MAX_TEXT_CHARS.toLocaleString()} characters.`); return; }
    addBills(t, Boolean(d.medical));
  };
  useEffect(() => { intake.current = handleDrop; });
  useEffect(() => {
    const first = takePending();
    if (first) { intake.current(first); first.taken?.(); }
    return subscribe((d) => { intake.current(d); d.taken?.(); });
  }, []);
  // The first row that needs the person (a figure to confirm, a repeat to decide) is brought into view once, so nobody scrolls to find it.
  const attention = jobs.find((j) => ["review", "duplicate", "mapping"].includes(j.state))?.id;
  const shown = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!attention || shown.current === attention) return;
    shown.current = attention;
    document.querySelector(`[data-job="${attention}"]`)?.scrollIntoView({ block: "nearest" });
  }, [attention]);
  useEffect(() => {
    if (!autoRun.current || busy || !ready.length) return;
    autoRun.current = false;
    void runAll();
  }, [busy, ready.length]);

  // Shown only until the first bill of their own: anything typed, dropped or loaded from an example puts it away.
  const firstRun = !jobs.length && !text && !example && !state.invoices.some((i) => i.source !== "demo" && !isSimulated(i));
  function goToBill(where: string | undefined) {
    const next = intakeTab(where);
    setTab(next);
    setTimeout(() => (document.querySelector(next === "text" ? "#paste" : '[data-slot="file-dropzone"] input[type="file"]') as HTMLElement | null)?.focus(), 150);
  }

  return (
    <>
      <PageHeader title="Check a bill" description="Add a bill. We’ll check the numbers and show any charges worth reviewing, with the evidence and a ready-to-copy question." />
      <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-4">
          {before && jobs.some((j) => j.state === "done") && !jobs.some((j) => ["ready", "running", "review", "mapping", "duplicate"].includes(j.state)) && <ImportDiffBanner before={before} after={state} currency={state.settings.currency} />}
          <Handoff jobs={jobs} onMore={() => { setTab("files"); setTimeout(() => (document.querySelector('[data-slot="file-dropzone"] input[type="file"]') as HTMLInputElement | null)?.click(), 150); }} />
          <ol aria-label="How it works" className="hidden grid-cols-3 gap-2 sm:grid">
            {["Add your bill", "We check it against your history", "See what we found"].map((s, n) => (
              <motion.li key={s} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.08 * n, ease: [0.23, 1, 0.32, 1] }}
                className="flex flex-col items-start gap-1.5 rounded-lg border bg-card px-3 py-2.5 text-xs text-muted-foreground shadow-xs sm:flex-row sm:items-center sm:gap-2.5 sm:text-sm">
                <span className="num grid size-6 shrink-0 place-items-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{n + 1}</span>{s}
              </motion.li>
            ))}
          </ol>
          <Tabs value={tab} onValueChange={(v) => setTab(v as "files" | "text")}>
            <TabsList variant="line" aria-label="Input method" className="h-11 gap-4">
              <TabsTrigger value="files" className="min-h-11 flex-none px-1 after:hidden data-active:font-semibold data-active:bg-transparent data-active:shadow-none dark:data-active:bg-transparent focus-visible:ring-0">Upload files</TabsTrigger>
              <TabsTrigger value="text" className="min-h-11 flex-none px-1 after:hidden data-active:font-semibold data-active:bg-transparent data-active:shadow-none dark:data-active:bg-transparent focus-visible:ring-0">Paste text</TabsTrigger>
            </TabsList>
          </Tabs>

          {tab === "files" ? (
            <>
              <label className="pointer-fine:hidden inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground active:scale-[0.98]">
                <Camera className="size-5" aria-hidden />Snap a bill
                <input type="file" accept="image/*" capture="environment" className="sr-only" aria-label="Take a photo of an invoice" onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ""; }} />
              </label>
              <label className="pointer-fine:hidden -mt-2 inline-flex min-h-11 cursor-pointer items-center justify-center text-sm font-medium underline underline-offset-4">
                Several pages? Photograph them one by one
                <input type="file" accept="image/*" capture="environment" className="sr-only" aria-label="Photograph one page of a longer bill" onChange={(e) => { if (e.target.files) void addFiles(e.target.files, { hold: true }); e.target.value = ""; }} />
              </label>
              <PasteButton onPasted={(d) => handleDrop({ ...d, medical: routeDrop(d.files, d.text) === "medical" })} />
              <FileDropzone
                onFiles={(l) => { const all = Array.from(l); void addFiles(all, { auto: !(all.length > 1 && all.every((f) => IS_PHOTO.test(f.name))) }); /* several photos may be pages of one bill, so they wait to be joined */ }} accept={INTAKE_ACCEPT} inputLabel="Choose invoice files" label="Add your bills" status={dropStatus(jobs)}
                hint={`PDF, photo or scan, spreadsheet, bank file, Word, email or ZIP, mixed together · up to ${MAX_FILES} files`}
              />
              <p className="px-1 text-xs text-muted-foreground" data-testid="scope-notice">Your file is read in this browser. We check totals, line items, tax and price changes; you review any flagged charges before acting.</p>
              {emailIntake && <p className="px-1 text-xs text-muted-foreground" data-testid="auto-intake">Tired of uploading? <Link href="/settings?tab=privacy" className="font-medium text-foreground underline-offset-4 hover:underline">Have bills sent to Overbill by email</Link>. Unlike files you add here, emailed bills go to our server and wait there, encrypted, for up to 14 days until you move them to this device to be checked. Medical bills are not kept there.</p>}
              <details className="rounded-lg bg-muted/60 px-3 py-2 text-sm" data-testid="email-tip">
                <summary className="min-h-9 cursor-pointer font-medium">Tip: check a whole year of bills in seconds</summary>
                <ol className="mt-1 list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
                  <li>In Gmail, Apple Mail or Outlook, search for <code className="rounded bg-card px-1">factuur OR invoice OR zorgnota</code>.</li>
                  <li>Select the results and drag them here (Apple Mail, Outlook), or save them as .eml files first (Gmail: ⋮ then Download message).</li>
                  <li>With 4+ months of history Overbill can spot price creep and sudden jumps. Up to {MAX_FILES} files at once.</li>
                </ol>
              </details>
              <div className="pointer-fine:block hidden"><PhoneLink onFile={(f) => void addFiles([f])} /></div>
            </>
          ) : (
            <Card className="p-4">
              <label htmlFor="paste" className="mb-1 block text-sm font-medium">Paste invoice text{pasted && <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs font-normal">Pasted from clipboard</span>}</label>
              <p className="mb-2 text-xs text-muted-foreground">Paste an email, receipt or note, in English or Dutch. You see what was read before anything is checked.</p>
              <Textarea id="paste" value={text} onChange={(e) => setText(e.target.value)} rows={11} placeholder={"Paste anything, for example:\n\nNorthwind Hosting, invoice 2026-0047\nServer 166.98\nBackup add-on 9.99\nTotal 176.97"} className="text-sm leading-relaxed" />
              <PastePreview text={text} />
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span>Try a messy one:</span>{MESSY_EXAMPLES.map((x) => <button key={x.label} type="button" onClick={() => setText(x.text)} className="inline-flex min-h-9 cursor-pointer items-center rounded-full bg-muted px-3 font-medium text-foreground hover:bg-accent">{x.label}</button>)}</div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <button type="button" onClick={downloadCsvTemplate} className="mr-4 cursor-pointer text-sm font-medium text-primary hover:underline">Download CSV template</button><button type="button" onClick={() => setText(SAMPLE_TEXT)} className="cursor-pointer text-sm font-medium text-primary hover:underline">Try a sample bill</button>
                <Button variant="primary" disabled={!text.trim() || busy} onClick={addText}>Check pasted invoice</Button>
              </div>
            </Card>
          )}

          <p role="status" className="min-h-5 text-sm text-warn">{notice}</p>
          {/* Below the upload box: adding the bill comes first, the questions are for someone who is not ready to. */}
          {firstRun && <IntakeCard onGo={goToBill} />}
          {statements.map((st, i) => (
            <div key={`${st.name}-${i}`} role="status" className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/50 px-4 py-3 text-sm">
              <p><strong>{st.name}</strong> looks like a bank statement ({st.rows} row{st.rows === 1 ? "" : "s"}), not a bill. It is checked for payments made twice, on this device.</p>
              <Button size="sm" variant="primary" onClick={() => { handOverStatement({ name: st.name, csv: st.csv }); router.push("/payments"); }}>Check it for double payments</Button>
            </div>
          ))}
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
              <SectionHeader title={`${jobs.length} item${jobs.length === 1 ? "" : "s"}`} description="Files are read on this device." />
              {(jobs.filter((j) => j.state === "running").length > 1 || (busy && ready.length > 0 && jobs.some((j) => j.state === "running")) || jobs.filter((j) => j.state === "duplicate").length > 1) && (
                <div className="flex flex-wrap gap-2 border-b border-line px-5 py-2 max-sm:px-3">
                  {(jobs.filter((j) => j.state === "running").length > 1 || (busy && ready.length > 0 && jobs.some((j) => j.state === "running"))) && <Button size="sm" className="min-h-11" onClick={cancelAll}><X className="size-3.5" aria-hidden />Cancel all</Button>}
                  {jobs.filter((j) => j.state === "duplicate").length > 1 && <Button size="sm" className="min-h-11" onClick={() => jobs.filter((j) => j.state === "duplicate").forEach((j) => resolveDupe(j, "skip"))}>Skip all {jobs.filter((j) => j.state === "duplicate").length} repeats</Button>}
                </div>
              )}
              <ul className="divide-y divide-line">
                <AnimatePresence initial={false}>{jobs.map((j) => <JobRow key={j.id} job={j} busy={busy} onRemove={() => remove(j.id)} onRetry={() => retry(j)} onCancel={() => (j.intake ? stopIntake(j.intake) : cancel(j))} onPaste={() => { remove(j.id); setTab("text"); setTimeout(() => document.getElementById("paste")?.focus(), 50); }} onConfirm={(e) => process(j, e)} onDupe={(c) => resolveDupe(j, c)} onDateOrder={(order) => { const a = j.csv; if (!a?.dates) return; rememberDateOrder(a.dates.layout, order); process(j, undefined, datedText(a, a.map, a.dates.columns, order)); }} onMap={(map) => { const a = j.csv; if (!a) return; rememberMapping(a, map); process(j, undefined, mappedText(a, map)); }} />)}</AnimatePresence>
              </ul>
              {photos.length > 1 && !busy && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3 max-sm:px-3">
                  <p className="text-sm text-muted-foreground">Are these photos pages of one bill?</p>
                  <Button size="sm" className="min-h-11" onClick={joinPhotos}>Read {Math.min(photos.length, MAX_PHOTO_PAGES)} photos as one bill</Button>
                </div>
              )}
              {ready.length > 0 && (
                <div className="flex justify-end border-t border-line p-4"><Button variant="primary" disabled={busy} onClick={runAll}>{busy ? <LoaderCircle className="ig-spin size-4" aria-hidden /> : null}Read and check {ready.length} invoice{ready.length === 1 ? "" : "s"}</Button></div>
              )}
            </Card>
          )}
        </div>

        <aside className="space-y-3 sm:space-y-4">
          <Card className="p-4 sm:p-5">
            <h2 id="privacy-demo-limits" className="display flex items-center gap-2 text-base font-semibold"><ShieldCheck className="size-4 text-primary" aria-hidden />Private on this device</h2>
            <p className="mt-2 text-sm text-muted-foreground">Bills you add on this screen are read in your browser and never uploaded. What we read from them is saved on this device only, unencrypted unless you turn on the lock. Bills you email in or fetch from Gmail wait on our server first.</p>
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

/** Terms the local AI quoted from the bill. Nothing is saved until you press Save; the line it came from is shown so you can check it. */
function RuleProposals({ invoiceId, proposals }: { invoiceId: string; proposals: RuleProposal[] }) {
  const state = useAppState();
  const [gone, setGone] = useState<number[]>([]);
  const inv = state.invoices.find((i) => i.id === invoiceId);
  if (!inv) return null;
  const vendor = state.vendors.find((v) => v.id === inv.vendorId);
  const save = (p: RuleProposal, n: number) => {
    if (p.kind === "contract_rate") actions.addContractRate({ vendorId: inv.vendorId, match: p.match, unitPrice: p.unitPrice, unit: p.unit, currency: inv.currency, note: "Proposed by the local AI, confirmed by you" });
    else actions.updateVendor(inv.vendorId, { contract: { ...vendor?.contract, renewalDate: p.date, ...(p.noticeDays !== undefined ? { noticeDays: p.noticeDays } : {}) } });
    setGone([...gone, n]);
  };
  const left = proposals.map((p, n) => ({ p, n })).filter((x) => !gone.includes(x.n));
  if (!left.length) return null;
  return (
    <section aria-label="Terms found in this bill" data-testid="rule-proposals" className="mt-2 rounded-lg bg-muted/60 p-3 text-sm">
      <p className="font-medium">The local AI found terms in this bill. Check the quoted line, then save or skip.</p>
      <ul className="mt-1 divide-y divide-line">{left.map(({ p, n }) => (
        <li key={n} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
          <span className="min-w-0 flex-1"><strong>{p.kind === "contract_rate" ? `Agreed rate: ${p.match} at ${p.unitPrice} per ${p.unit}` : `Renews ${p.date}${p.noticeDays !== undefined ? `, ${p.noticeDays} days notice` : ""}`}</strong><span className="block break-words text-xs text-muted-foreground">From: “{p.evidence}”</span></span>
          <Button size="sm" onClick={() => save(p, n)}>Save</Button>
          <button type="button" className="min-h-9 cursor-pointer text-xs text-muted-foreground hover:text-foreground" onClick={() => setGone([...gone, n])}>Skip</button>
        </li>))}</ul>
    </section>
  );
}

function ResultChip({ id }: { id: string }) {
  const { state, audits } = useAudited();
  const a = audits[id];
  const c = a ? effectiveClassification(state, a, audits) : null;
  const invoice = state.invoices.find((i) => i.id === id);
  useEffect(() => { if (c === "CLEAR" && !invoice?.isCredit && !invoice?.medical && !(invoice && isSimulated(invoice))) celebrate({ kind: "clear", message: "All read. Nothing flagged (not a guarantee)" }); }, [c, invoice]);
  // Real catches only: open findings with money or a payee question, once per bill, never for demo or credit notes.
  const caught = useRef(new Set<string>());
  useEffect(() => {
    if (!a || !invoice || invoice.isCredit || isSimulated(invoice) || caught.current.has(id)) return;
    const m = catchMoment(a.findings.filter((f) => isOpen(state, f)), (x) => formatMoney(x, invoice.currency));
    if (!m) return;
    caught.current.add(id);
    celebrate({ kind: m.severe ? "alert" : "catch", message: m.message });
  }, [a, invoice, id, state]);
  if (!a || !c) return null;
  const others = invoice ? state.invoices.filter((i) => i.id !== id && i.vendorId === invoice.vendorId && !i.isCredit && !isSimulated(i)).length : 0;
  // The biggest open overcharge on this bill, one tap from a copied dispute message.
  const top = invoice && !invoice.isCredit && !isSimulated(invoice)
    ? a.findings.filter((f) => !f.informational && isOpen(state, f) && D(f.amountAtRisk).gt(0)).sort((x, y) => D(y.amountAtRisk).comparedTo(D(x.amountAtRisk)))[0]
    : undefined;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {invoice?.isCredit ? <Pill tone="info">Credit note</Pill> : invoice && isSimulated(invoice) ? <Pill tone="bad">Simulated: not your bill</Pill> : <ClassBadge value={c} size="sm" />}
      <span className="text-sm text-muted-foreground">{invoice?.isCredit ? "Tracked separately, not audited or payable" : invoice && isSimulated(invoice) ? "Your file was not read. This is a demo example, not an audit." : a.findings.some((f) => !f.informational) ? `${a.findings.filter((f) => !f.informational).length} finding${a.findings.filter((f) => !f.informational).length === 1 ? "" : "s"}` : a.findings.length ? "Nothing flagged. One check could not run (see the notice)" : "Nothing flagged by our checks (not a guarantee)"}</span>
      <Link href={`/invoices/${id}`} className="inline-flex min-h-11 items-center rounded-full bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90">{a.findings.length ? "See what we found" : "Open invoice"}</Link>
      {top && invoice && <button type="button" data-testid="push-back-top" onClick={() => { void pushBack(invoice, top, state.user.name); }} className="num inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-primary/40 px-3 text-sm font-medium text-primary hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring"><Check className="size-4" aria-hidden />Dispute {formatMoney(top.amountAtRisk, invoice.currency)}</button>}
      {invoice && !invoice.isCredit && !isSimulated(invoice) && <p className="num w-full text-xs text-muted-foreground">{others ? `${others} other bill${others === 1 ? "" : "s"} from ${invoice.vendorName} on file to compare with.` : `No other bills from ${invoice.vendorName} on file to compare with yet.`}</p>}
      {invoice && !invoice.isCredit && !isSimulated(invoice) && <ScanSweep inv={invoice} findings={a.findings.filter((f) => isOpen(state, f))} />}
    </div>
  );
}

/** Calm three-step progress with a soft scan beam over the active step, instead of a spinner. */
function ScanProgress({ job }: { job: Job }) {
  const reduce = useStill();
  const isImage = job.type?.startsWith("image/");
  const steps = [
    { name: INTAKE_STEPS[0], detail: isImage ? "Enhancing image clarity" : "Opening your document" },
    { name: INTAKE_STEPS[1], detail: job.extracted ? `${job.extracted.lines.length} line${job.extracted.lines.length === 1 ? "" : "s"} found` : "Finding the line items" },
    { name: INTAKE_STEPS[2], detail: job.extracted ? `${job.extracted.lines.length} line${job.extracted.lines.length === 1 ? "" : "s"} against ${RULES.length} checks and your history` : `Running ${RULES.length} checks` },
    { name: INTAKE_STEPS[3], detail: "" },
  ];
  // Four plain stages, each really reached: Reading, Parsing, Checking, Done. `step` is set by the run itself, never guessed from the bar.
  const active = Math.min(job.step ?? 0, steps.length - 1);
  const shown = blendedPct(active, steps.length, job.state === "review" || active !== 1 ? 0 : (job.progress - STAGES[0].at) / (STAGES[1].at + 5 - STAGES[0].at));
  const cheer = encouragement(active, steps.length);
  return (
    <div className="mt-3" role="group" aria-label={`Progress for ${job.name}`}>
      <p className="mb-2 flex items-center gap-2.5 text-sm font-medium text-muted-foreground"><Owl size={32} mood="scan" />{job.state === "review" ? "Almost there. Check these for me?" : "Hoo's counting? Your owl is checking every line."}</p>
      <ol className="space-y-1.5">
        {steps.map(({ name, detail }, i) => {
          const label = name;
          const done = i < active;
          const now = i === active && job.state === "running";
          return (
            <li key={label} aria-current={now ? "step" : undefined} className={cn("flex items-center gap-2.5 text-sm transition-colors", now ? "text-foreground" : done ? "text-muted-foreground" : "text-muted-foreground/70")}>
              <span className="flex w-8 shrink-0 justify-center"><span className={cn("grid size-5 place-items-center rounded-full text-xs font-semibold transition-colors", done ? "bg-primary text-primary-foreground" : now ? "bg-primary/15 text-primary ring-1 ring-primary/40" : "bg-muted text-muted-foreground")}>{done ? <Check className="size-3" aria-hidden /> : i + 1}</span></span>
              <span><span className={cn(now && "font-medium")}>{now && job.state === "running" ? <ShimmerText>{label}</ShimmerText> : label}</span>{detail ? <span className="text-muted-foreground"> · {detail}</span> : null}{now ? "…" : ""}</span>
            </li>
          );
        })}
      </ol>
      <div role="progressbar" aria-label={`Progress for ${job.name}`} aria-valuenow={shown} aria-valuetext={`${active} of ${steps.length} steps done, ${shown}%`} aria-valuemin={0} aria-valuemax={100} className="relative mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
        <motion.div className="relative h-full overflow-hidden rounded-full bg-primary" initial={false} animate={{ width: `${shown}%` }} transition={SPRING}>
          {!reduce && job.state === "running" && <span aria-hidden className="shimmer-x absolute inset-y-0 w-1/4 bg-white/30" />}
        </motion.div>
      </div>
      <p className="sr-only" aria-live="polite">{job.stage}</p>
      <p className="num mt-1 flex justify-between text-xs text-muted-foreground"><span>Step {Math.min(active + 1, steps.length)} of {steps.length} · {cheer.text}</span><span>{shown}%</span></p>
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

function JobRow({ job, busy, onRemove, onRetry, onCancel, onPaste, onConfirm, onDupe, onMap, onDateOrder }: { job: Job; busy: boolean; onRemove: () => void; onRetry: () => void; onCancel: () => void; onPaste: () => void; onConfirm: (e: ExtractedInvoice) => void; onDupe: (c: DupeChoice) => void; onMap: (m: CsvMap) => void; onDateOrder: (o: DateOrder) => void }) {
  return (
    <motion.li layout initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }} transition={{ duration: 0.25, ease: [0.23, 1, 0.32, 1] }} className="px-5 py-4 max-sm:px-3" data-state={job.state} data-job={job.id}>
      <div className="flex items-start gap-3">
        <span className="relative mt-0.5 grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-border/50 bg-muted text-primary"><Icon name={job.name} type={job.type} />{job.state === "running" && <span aria-hidden className="scan-beam absolute inset-x-0 top-0 h-full motion-reduce:hidden" />}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-3">
            <p className="truncate text-sm font-medium">{job.name} {job.size ? <span className="font-normal text-muted-foreground">({kb(job.size)})</span> : null}</p>
            {job.state === "running" && <Button size="sm" className="min-h-11 shrink-0" onClick={onCancel} aria-label={`Cancel ${job.name}`}><X className="size-3.5" aria-hidden />Cancel</Button>}
            {job.state !== "running" && !(busy && job.state === "ready") && <button type="button" onClick={onRemove} aria-label={`Remove ${job.name}`} className="cursor-pointer rounded-md p-1.5 text-muted-foreground hover:bg-canvas hover:text-ink"><X className="size-4" /></button>}
          </div>
          {job.state === "ready" && <p className="text-sm text-muted-foreground">Ready to check</p>}
          {(job.state === "invalid" || job.state === "failed") && <Trouble job={job} busy={busy} onRetry={onRetry} onPaste={onPaste} onRemove={onRemove} />}
          {job.state === "cancelled" && <div role="status" className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">Cancelled. Nothing was added.<Button size="sm" className="min-h-11" disabled={busy} onClick={onRetry}><RefreshCw className="size-3.5" aria-hidden />Try again</Button></div>}
          {job.state === "running" && job.intake && <StageTrack step={0} name={job.name} />}
          {((job.state === "running" && !job.intake) || job.state === "review") && (
            <ScanProgress job={job} />
          )}
          {job.state === "mapping" && job.csv && (job.csv.dates ? <DateOrderForm q={job.csv.dates} onPick={onDateOrder} /> : <MappingForm a={job.csv} onMap={onMap} />)}
          {job.state === "review" && job.extracted && <div className="max-sm:-ml-[3.25rem]">{vaultEnabled() && <p className="mt-2 text-xs text-muted-foreground">Confirm before you leave this page. With the lock on, unfinished bills are not stored.</p>}<SourceCheck blob={job.blob} pages={job.pages} name={job.name} extracted={job.extracted} /><ReviewForm e={job.extracted} onConfirm={onConfirm} /></div>}
          {job.state === "duplicate" && job.dupe && <DupePrompt dupe={job.dupe} onChoose={onDupe} />}
          {job.state === "skipped" && <p role="status" className="mt-1 text-sm text-muted-foreground">Skipped. Nothing was added: you already have this bill.</p>}
          {job.state === "linked" && <p role="status" className="mt-1 text-sm text-muted-foreground">{job.dupe?.linkAs === "revision" ? "Linked as a revision of the bill you already have. The saved bill is unchanged and nothing was counted twice." : "Linked as a re-sent copy of the bill you already have. Nothing was added or counted twice."}</p>}
          {job.state === "done" && job.invoiceId && <div className="mt-1.5"><ResultChip id={job.invoiceId} />{job.proposals?.length ? <RuleProposals invoiceId={job.invoiceId} proposals={job.proposals} /> : null}</div>}
          {job.state !== "invalid" && <Attachment job={job} />}
          {job.state === "done" && <p className="mt-1 text-xs text-muted-foreground">The file itself is not saved: only the extracted fields are kept (unencrypted, this browser). View or download it here before you close this page.</p>}
        </div>
      </div>
    </motion.li>
  );
}

/** Asks what to do when a bill repeats one already saved. Nothing is stored until the person answers. One line and three buttons; the rest is one tap away. */
function DupePrompt({ dupe, onChoose }: { dupe: ImportDupe; onChoose: (c: DupeChoice) => void }) {
  const m = dupe.match;
  const revision = dupe.linkAs === "revision";
  return (
    <div role="group" aria-label="This bill may already be saved" data-testid="dupe-prompt" className="mt-2 rounded-xl bg-warn-bg p-3 text-sm text-warn ring-1 ring-warn-line">
      <p className="flex items-start gap-2 font-semibold"><AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />{dupe.headline}</p>
      <p className="mt-1 pl-6">{dupe.detail} <Link href={`/invoices/${m.id}`} className="font-medium underline underline-offset-2">Open the saved bill</Link></p>
      <div className="mt-2 flex flex-wrap gap-2 pl-6">
        <Button size="sm" variant="primary" className="min-h-11" onClick={() => onChoose("skip")}>Skip</Button>
        <Button size="sm" className="min-h-11" onClick={() => onChoose("keep")}>Keep separate</Button>
        {dupe.canLink && <Button size="sm" className="min-h-11" onClick={() => onChoose("link")}>{revision ? "Link as revision" : "Link as re-sent copy"}</Button>}
      </div>
      <details className="mt-2 pl-6 text-xs">
        <summary className="min-h-6 cursor-pointer font-medium">What do these do?</summary>
        <p className="mt-1">{`Skip adds nothing. Keep separate saves this as its own bill, and the checks will flag the repeat.${dupe.canLink ? ` Link adds nothing either, but notes on the saved bill that ${revision ? "a revised copy with another total arrived (the saved total stays as it is)" : "it arrived again"}.` : ""}`}</p>
      </details>
    </div>
  );
}

/** What went wrong with a file, what to do about it, and a button for each way out. */
function Trouble({ job, busy, onRetry, onPaste, onRemove }: { job: Job; busy: boolean; onRetry: () => void; onPaste: () => void; onRemove: () => void }) {
  const p = explain(job.error ?? "");
  const can = (a: FixAction) => p.actions.includes(a);
  const retryable = job.state === "failed" && can("retry");
  return (
    <div role="alert" data-testid="intake-problem" data-code={p.code} className="mt-1">
      <p className="flex items-start gap-1.5 text-sm text-bad"><AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />{p.message}</p>
      <p className="mt-1 pl-5.5 text-sm text-muted-foreground">{p.fix}</p>
      <div className="mt-1.5 flex flex-wrap gap-2 pl-5.5">
        {retryable && <Button size="sm" className="min-h-11" disabled={busy} onClick={onRetry}><RefreshCw className="size-3.5" aria-hidden />Try again</Button>}
        {can("paste") && <Button size="sm" className="min-h-11" onClick={onPaste}><ClipboardPaste className="size-3.5" aria-hidden />Paste the text instead</Button>}
        {can("remove") && <Button size="sm" className="min-h-11" onClick={onRemove}><X className="size-3.5" aria-hidden />Remove</Button>}
      </div>
    </div>
  );
}

/** The four plain stages for a file that is still being opened. */
function StageTrack({ step, name }: { step: number; name: string }) {
  const st = stepStates(step, false);
  return (
    <ol aria-label={`Progress for ${name}`} className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {INTAKE_STEPS.map((l, i) => <li key={l} aria-current={st[i] === "active" ? "step" : undefined} className={cn("flex items-center gap-1", st[i] === "active" && "font-medium text-foreground")}>{st[i] === "done" ? <Check className="size-3" aria-hidden /> : st[i] === "active" ? <LoaderCircle className="ig-spin size-3" aria-hidden /> : <span aria-hidden className="size-3 rounded-full border border-line" />}{l}</li>)}
    </ol>
  );
}

/** When everything has settled: where to go next, and a way to add more without leaving. It never moves the page for you, so edits and the open filters on other pages stay as they are. */
function Handoff({ jobs, onMore }: { jobs: Job[]; onMore: () => void }) {
  const { state, audits } = useAudited();
  const router = useRouter();
  const open = ["ready", "running", "review", "mapping", "duplicate"];
  const done = jobs.filter((j) => j.state === "done" && j.invoiceId);
  const settled = done.length > 0 && !jobs.some((j) => open.includes(j.state));
  const mine = state.invoices.filter((i) => !i.isCredit && i.source !== "demo").length;
  const firstId = settled && done.length === 1 && mine === 1 ? done[0].invoiceId : undefined;
  // The very first bill someone ever checks opens by itself: the result is the point, not a "go and look" button. Once only, never for later bills.
  useEffect(() => {
    if (!firstId) return;
    try { if (localStorage.getItem("overbill:first-open")) return; localStorage.setItem("overbill:first-open", "1"); } catch { return; }
    const t = setTimeout(() => router.push(`/invoices/${firstId}`), 500);
    return () => clearTimeout(t);
  }, [firstId, router]);
  // An example opens its result too. Replace, so Back does not run it again.
  const exampleId = settled && jobs.length === 1 && done.length === 1 && state.invoices.find((i) => i.id === done[0].invoiceId)?.source === "demo" ? done[0].invoiceId : undefined;
  useEffect(() => {
    if (!exampleId) return;
    const t = setTimeout(() => router.replace(`/invoices/${exampleId}`), 500);
    return () => clearTimeout(t);
  }, [exampleId, router]);
  // The end of the visit: a calm closing line, held back so a catch (the peak) is seen first. No confetti, since "nothing flagged" is not a guarantee.
  const finished = settled ? done.length : 0;
  useEffect(() => {
    if (!finished) return;
    const t = setTimeout(() => celebrate({ kind: "step", message: `${finished} bill${finished === 1 ? "" : "s"} checked and saved` }), 3000);
    return () => clearTimeout(t);
  }, [finished]);
  if (!settled) return null;
  const withFindings = done.filter((j) => (audits[j.invoiceId!]?.findings ?? []).some((f) => !f.informational && isOpen(state, f)));
  const count = withFindings.reduce((n, j) => n + audits[j.invoiceId!].findings.filter((f) => !f.informational && isOpen(state, f)).length, 0);
  // The money first: what may be overcharged, per currency (never added across currencies).
  const atStake = new Map<string, ReturnType<typeof D>>();
  for (const j of withFindings) {
    const inv = state.invoices.find((i) => i.id === j.invoiceId);
    if (!inv || inv.isCredit || isSimulated(inv) || holdOf(inv) !== null) continue;
    const x = invoiceExposure(audits[inv.id].findings.filter((f) => !f.informational && isOpen(state, f, audits)), inv.total);
    if (D(x).gt(0)) atStake.set(inv.currency, D(x).plus(atStake.get(inv.currency) ?? 0));
  }
  const stake = [...atStake].map(([currency, v]) => formatMoney(v.toFixed(2), currency)).join(" + ");
  // "All lines add up" is only said when they do, to the cent, even if the person confirmed the bill prints other figures.
  const only = done.length === 1 ? state.invoices.find((i) => i.id === done[0].invoiceId) : undefined;
  const offBy = only ? residualOf(only)?.residualMinor !== BigInt(0) : false;
  const href = withFindings.length === 1 ? `/invoices/${withFindings[0].invoiceId}` : withFindings.length > 1 ? "/findings" : done.length === 1 ? `/invoices/${done[0].invoiceId}` : "/invoices";
  return (
    <div role="status" data-testid="handoff" className="flex flex-wrap items-center gap-3 rounded-xl bg-card p-3 text-sm ring-1 ring-border">
      <p className="min-w-0 flex-1 basis-48"><strong className="font-semibold">{done.length} bill{done.length === 1 ? "" : "s"} checked.</strong> {stake && <strong className="num font-semibold text-warn">Possible overcharge: {stake}. </strong>}{count ? `${count} finding${count === 1 ? " needs" : "s need"} your eye.` : done.length === 1 ? offBy ? "Unreconciled: the total does not match its lines. Needs review." : `All ${only?.lineItems.length ?? 0} lines add up. No overcharge found (not a guarantee). Open it to check the price against what you agreed.` : "Nothing to review right now (not a guarantee)."}</p>
      <Link href={href} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-primary px-4 font-semibold text-primary-foreground hover:opacity-90">{count ? (withFindings.length === 1 ? "Open the bill" : "Review findings") : done.length === 1 ? "Open the bill" : "See your bills"}<ArrowRight className="size-4" aria-hidden /></Link>
      <button type="button" onClick={onMore} className="min-h-11 cursor-pointer rounded-full px-3 font-medium text-muted-foreground hover:bg-muted">Add more files</button>
    </div>
  );
}

const LABELS: Record<FieldKey, string> = { vendorName: "vendor", number: "invoice number", date: "invoice date", dueDate: "due date", currency: "currency", total: "total" };

function LineConfidence({ row, reconciled, line, onFix }: { row: { description: string; quantity: string; unitPrice: string; total: string }; reconciled: boolean; line: number; onFix: (k: "quantity" | "unitPrice" | "total", value: string) => void }) {
  const c = checkLine(row, reconciled);
  if (c.confidence === "high") return null; // a line with nothing wrong stays quiet
  const names = { quantity: "quantity", unitPrice: "unit price", total: "line total" } as const;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 text-xs">
      <span className={cn("font-medium", c.confidence === "medium" ? "text-muted-foreground" : "text-warn")}>{c.confidence === "unreconciled" ? "Needs review · Unreconciled" : `${c.confidence === "medium" ? "Medium" : "Low"} confidence`}</span>
      <span className="text-muted-foreground">{c.reason}</span>
      {c.fixes.map((f) => <button key={f.field} type="button" aria-label={`Line ${line}: set ${names[f.field]} to ${f.value}`} onClick={() => onFix(f.field, f.value)} className="min-h-9 cursor-pointer font-medium text-primary hover:underline">Set {names[f.field]} to {f.value}</button>)}
    </div>
  );
}

function TagChip({ tag }: { tag: FieldTag | undefined }) {
  if (!tag || tag === "verified") return null;
  return <span data-tag={tag} className={cn("rounded-full px-1.5 py-px text-[10px] font-semibold", tag === "vendor-overcharge" ? "bg-bad-bg text-bad" : "bg-warn-bg text-warn")}>{TAG_LABEL[tag]}</span>;
}

/** Spells the date out ("4 May 2026") so a day/month mix-up shows, and offers the other reading when the bill was ambiguous. */
function DateHint({ read, flagged, onPick }: { read: TypedDate; flagged: boolean; onPick: (iso: string) => void }) {
  const btn = "min-h-9 cursor-pointer font-semibold text-primary hover:underline";
  if (read.kind === "empty") return null;
  if (read.kind === "bad") return <p role="status" className="mt-1 text-xs text-bad">Enter a date such as 2026-11-25 or 25/11/2026.</p>;
  if (read.kind === "ambiguous") return (
    <p role="status" className="mt-1 text-xs text-warn">Could be day-first or month-first. Pick one:{" "}
      <button type="button" className={btn} onClick={() => onPick(read.dayFirst)}>{spelledDate(read.dayFirst)}</button>{" or "}
      <button type="button" className={btn} onClick={() => onPick(read.monthFirst)}>{spelledDate(read.monthFirst)}</button></p>
  );
  const other = flagged ? otherReading(read.iso) : null;
  return (
    <p role="status" className="mt-1 text-xs text-muted-foreground">{spelledDate(read.iso)}{other && <> · the bill was unclear. <button type="button" className={btn} onClick={() => onPick(other)}>Use {spelledDate(other)} instead</button></>}</p>
  );
}

function ReviewForm({ e, onConfirm }: { e: ExtractedInvoice; onConfirm: (e: ExtractedInvoice) => void }) {
  const knownVendors = useAppState().vendors.map((x) => x.name);
  const [v, setV] = useState({ vendorName: e.vendorName, number: e.number, date: e.date, dueDate: e.dueDate, currency: e.currency, total: e.total });
  const [medical, setMedical] = useState(Boolean(e.medical));
  const [printedFor, setPrintedFor] = useState(""); // the figures the tick was given for: it lapses when one changes // "the bill really prints these figures", for totals that do not add up or a hard photo
  const [done, setDone] = useState(false); // one click, one invoice: a double-click or Enter-then-click must not add it twice
  const [ticked, setChecked] = useState(false); // flagged fields must be explicitly reviewed
  const flagged = (k: FieldKey) => e.lowConfidence.includes(k);
  // Only a field that holds a value can be confirmed: an empty one has nothing to compare with the invoice.
  const toCheck = confirmedOf(e.lowConfidence, v);
  const checked = ticked || toCheck.length === 0;
  // Land on the first field the reader was unsure about, so confirming is "check this one, press Enter". Only with a mouse or keyboard: on a phone it would throw up the keyboard unasked.
  useEffect(() => {
    if (typeof matchMedia === "undefined" || !matchMedia("(pointer: fine)").matches) return;
    const first = (["vendorName", "number", "date", "dueDate", "total"] as const).find((k) => e.lowConfidence.includes(k));
    if (first) document.getElementById({ vendorName: "rv-vendor", number: "rv-number", date: "rv-date", dueDate: "rv-due", total: "rv-total" }[first])?.focus({ preventScroll: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the review opens
  const vendorHint = suggestVendor(v.vendorName, [...knownVendors, ...KNOWN_UTILITIES]);
  const [rows, setRows] = useState(e.lines);
  const [edited, setEdited] = useState(false);
  const [openLines, setOpenLines] = useState<ReadonlySet<number>>(new Set()); // clean lines the person opened, or is typing in
  const openLine = (i: number) => setOpenLines((s) => (s.has(i) ? s : new Set([...s, i])));
  const [recalc, setRecalc] = useState(false);
  const prov = useMemo(() => fieldProvenance(e), [e]);
  // A reload or crash keeps the edits made on this screen (this tab only, never sent anywhere); the file itself is never stored.
  const [baseline] = useState(() => JSON.stringify({ v, rows: e.lines, medical: Boolean(e.medical) }));
  const draftValue = useMemo(() => ({ v, rows, medical }), [v, rows, medical]);
  const clearDraft = useSessionDraft(`review:${sha256Hex(JSON.stringify([e.vendorName, e.number, e.date, e.currency, e.total, e.lines, e.rawText ?? ""]))}`, draftValue, isReviewDraft, (d) => { setV(d.v); setRows(d.rows); setEdited(true); setMedical(d.medical); }, (d) => JSON.stringify(d) === baseline);
  const num = (x: string) => x.trim().replace(",", ".");
  const rowsOk = (!edited || rows.length > 0) && rows.every((l) => l.description.trim() && [l.quantity, l.unitPrice, l.total].every((x) => isValidDecimal(num(x)))); // a credit or adjustment line may be negative; the invoice total may not
  const cleanRows = rows.map((l) => ({ ...l, quantity: num(l.quantity), unitPrice: num(l.unitPrice), total: num(l.total) }));
  const sumOf = (kind: "item" | "fee") => cleanRows.filter((l) => l.kind === kind).reduce((a, l) => a.plus(D(l.total)), D(0)).toFixed(2);
  const figureKey = JSON.stringify([rows, v.total, v.currency, recalc]);
  const printed = printedFor === figureKey;
  const figures = recalc && rowsOk ? { subtotal: sumOf("item"), fees: sumOf("fee") } : {};
  const [focus, setFocus] = useState<FieldKey | null>(null); // the field being looked at: its source line is shown below
  const snippet = focus && e.rawText ? sourceSnippet(e.rawText, e, focus) : null;
  const [confirmedKeys, setConfirmedKeys] = useState<ReadonlySet<string>>(new Set());
  const refs = useRef<Record<string, HTMLInputElement | null>>({});
  const editRow = (i: number, k: "description" | "quantity" | "unitPrice" | "total", value: string) => {
    setEdited(true); setRows(rows.map((l, n) => (n === i ? { ...l, [k]: value } : l)));
    if (k !== "description") setConfirmedKeys((c) => { const n = new Set(c); n.delete(fieldKey(i, k)); return n; });
  };
  const foot = useMemo(() => crossFoot({ lines: rows, subtotal: e.subtotal }), [rows, e.subtotal]);
  const swaps = useMemo(() => detectColumnSwaps(rows, v.currency), [rows, v.currency]);
  const proofs = useMemo(() => lineProofs({ ...e, lines: rows, currency: v.currency }), [e, rows, v.currency]);
  const swapped = swaps.some((s) => s.certain);
  const tagOf = (key: string): FieldTag | undefined => (confirmedKeys.has(key) && foot.tags[key] && foot.tags[key] !== "verified" && foot.tags[key] !== "vendor-overcharge" ? "verified" : foot.tags[key]);
  const order = rows.flatMap((_, i) => (["quantity", "unitPrice", "total"] as const).map((f) => fieldKey(i, f)));
  const uncertain = new Set(order.filter((k) => { const t = tagOf(k); return t === "check-decimal" || t === "wrapped-line"; }));
  // The same charge twice is the commonest thing worth a question, so it is said here, before anything is confirmed.
  const lineKey = (l: (typeof rows)[number]) => [l.description.trim().toLowerCase(), l.quantity, l.unitPrice, l.total].join("|");
  const repeats = rows.flatMap((l, i) => { const first = rows.findIndex((x) => lineKey(x) === lineKey(l)); return first < i ? [{ line: i + 1, first: first + 1 }] : []; });
  const applyFix = (r: Repair) => {
    setEdited(true); setConfirmedKeys(new Set());
    if (r.why === "merge" && r.line !== null) setRows(rows.flatMap((l, n) => (n === r.line! - 1 ? [] : n === r.line ? [{ ...l, description: `${rows[n - 1].description} ${l.description}`.trim() }] : [l])));
    else if (r.line !== null && r.field !== "subtotal") editRow(r.line, r.field, r.to);
  };
  const onFieldKey = (key: string) => (ev: React.KeyboardEvent<HTMLInputElement>) => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.nativeEvent.isComposing) return;
    const go = (k: string | null) => { if (k) { ev.preventDefault(); refs.current[k]?.focus(); refs.current[k]?.select(); } return k !== null; };
    // Tab only jumps from a figure that is itself uncertain, so ordinary tabbing through the rest of the form is never taken over.
    if (ev.key === "Tab" && uncertain.has(key)) { go(nextUncertain(order, uncertain, key, ev.shiftKey ? -1 : 1)); return; }
    if (ev.key === "Enter" && uncertain.has(key)) { ev.preventDefault(); setConfirmedKeys(new Set([...confirmedKeys, key])); const rest = new Set(uncertain); rest.delete(key); go(nextUncertain(order, rest, key, 1, true)); }
  };
  const residual = rowsOk && isValidDecimal(num(v.total)) ? residualOf({ currency: v.currency as ExtractedInvoice["currency"], lineItems: cleanRows, discounts: e.discounts, fees: figures.fees ?? e.fees, taxAmount: e.taxAmount, total: num(v.total) }) : null;
  const gap = residual && residual.residualMinor !== BigInt(0) ? gapText(residual.difference, v.currency as ExtractedInvoice["currency"]) : null;
  const hardPhoto = e.method === "ocr" && e.ocrConfidence !== undefined && e.ocrConfidence < OCR_MIN_CONFIDENCE;
  const rec = reviewReconcile({ ...e, ...figures, lines: rowsOk ? cleanRows : e.lines }, amountOrRaw(v.total));
  const taxBasis = useMemo(() => (rowsOk && isValidDecimal(num(v.total)) ? taxBasisCheck({ lines: cleanRows, discounts: e.discounts, total: num(v.total), currency: v.currency as ExtractedInvoice["currency"], taxRate: e.taxRate, taxAmount: e.taxAmount }) : null), [rowsOk, cleanRows, v.total, v.currency, e.discounts, e.taxRate, e.taxAmount]);
  // Lines are only vouched for when the whole bill adds up to the cent; a 2-cent allowance is not enough for that.
  const reconciled = rowsOk && rec.status === "ok" && residual?.residualMinor === BigInt(0);
  // A medical bill needs all four stated by the bill or the person: nothing is filled in for them.
  const [confirmedCurrency, setConfirmedCurrency] = useState("");
  const currencyConfirmed = confirmedCurrency === v.currency;
  const currencyAssumed = medical && e.lowConfidence.includes("currency") && !currencyConfirmed;
  // Credit notes are kept as positive amounts, but people write them as "-100", so the sign is accepted and dropped there.
  const totalClean = amountOrRaw(e.isCredit ? v.total.trim().replace(/^[-\u2212]\s*/, "") : v.total);
  // Messy bills often have no number or due date. Those may be left blank: today's date and 30-day terms are used and labelled as assumptions.
  const dRead = readTypedDate(v.date), dueRead = readTypedDate(v.dueDate);
  const dateOk = dRead.kind === "empty" || dRead.kind === "ok", dueOk = dueRead.kind === "empty" || dueRead.kind === "ok";
  const valid = Boolean(v.vendorName.trim() && dateOk && dueOk && isCurrency(v.currency) && isValidDecimal(totalClean) && (!totalClean.startsWith("-") || e.total.startsWith("-")) && checked && rowsOk);
  const missing = medical ? [...(!v.vendorName.trim() ? ["vendor"] : []), ...(currencyAssumed ? ["currency"] : []), ...(!v.date.trim() ? ["invoice date"] : []), ...(!v.dueDate.trim() ? ["due date"] : [])] : [];
  const ready = valid && !missing.length;
  const finish = (): ExtractedInvoice => {
    const date = dRead.kind === "ok" ? dRead.iso : localISODate();
    const due = dueRead.kind === "ok" ? dueRead.iso : new Date(Date.parse(`${date}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
    const assumed = [...(e.notes ?? []), ...(!v.date.trim() ? ["No invoice date: today's date was used."] : []), ...(!v.dueDate.trim() ? ["No due date: 30 days after the invoice date was assumed."] : []), ...(!v.number.trim() ? ["No invoice number: duplicate checks by number are limited."] : [])];
    return { ...e, ...v, ...figures, lines: cleanRows, date, dueDate: due, total: totalClean, medical, lowConfidence: [], confirmedFields: toCheck, ...(JSON.stringify(draftValue) !== baseline ? { changed: true } : {}), ...(printed && (gap || hardPhoto || swapped) ? { figuresConfirmed: true } : {}), notes: [...assumed, ...(edited ? ["You edited the line items before the check."] : [])] };
  };
  const set = (k: keyof typeof v) => (ev: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: ev.target.value });
  return (
    <form className="mt-4 border-t border-border pt-4" onSubmit={(ev) => { ev.preventDefault(); if (ready && !done) { setDone(true); clearDraft(); onConfirm(finish()); } }}>
      <p className="mb-4 flex items-start gap-3 rounded-xl bg-warn-bg p-3 text-sm text-warn"><AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />A few details are unclear. Check the highlighted fields; the rest are ready.</p>
      {medical && <p className="mb-3 flex items-start gap-2 rounded-lg bg-primary/10 px-3 py-2 text-sm font-medium text-foreground ring-1 ring-primary/30"><HeartPulse className="mt-0.5 size-4 shrink-0" aria-hidden />This looks like a medical bill. Check every figure below against the paper or portal copy.</p>}
      {(e.notes?.length ?? 0) > 0 && <ul className="mb-3 list-disc space-y-1 pl-9 text-xs text-muted-foreground">{e.notes!.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      {(e.advisories?.length ?? 0) > 0 && <div className="mb-3 text-xs text-muted-foreground" data-testid="advisories"><p className="font-medium">For your information (nothing is blocked by these)</p><ul className="mt-1 list-disc space-y-1 pl-9">{e.advisories!.map((n, i) => <li key={i}>{n}</li>)}</ul></div>}
      {e.lines.length > 0 && (
        <section aria-labelledby="read-h" className="mb-5 text-sm">
          <h3 id="read-h" className="text-base font-semibold">What Overbill read</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{rows.length} line{rows.length === 1 ? "" : "s"}{e.notes ? ", partly guessed" : ""}. Fix anything that was misread.</p>
          {uncertain.size > 0 && <p className="mt-1 text-xs text-muted-foreground" data-testid="field-nav-hint">{uncertain.size} figure{uncertain.size === 1 ? "" : "s"} to check. Tab jumps to the next one, Enter confirms it.</p>}
          {foot.diagnoses.filter((d) => d.line === null).map((d, n) => <p key={n} data-testid="cross-foot" className="mt-1 text-xs text-warn">{d.message}</p>)}
          {repeats.map((r) => <p key={r.line} data-testid="repeated-line" className="mt-2 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn ring-1 ring-warn-line">Line {r.line} is the same as line {r.first}. Check you really had it twice.</p>)}
          <ul className="mt-3 grid gap-2">{rows.map((l, i) => {
            const clean = checkLine(l, reconciled).confidence === "high" && !foot.diagnoses.some((d) => d.line === i) && !swaps.some((s) => s.rows.includes(i)) && !(["quantity", "unitPrice", "total"] as const).some((f) => uncertain.has(fieldKey(i, f)));
            if (clean && !openLines.has(i)) return (
              <li key={i}>
                <button type="button" aria-label={`Edit line ${i + 1}: ${l.description}, ${l.total}`} onClick={() => openLine(i)} className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-xl bg-muted/60 px-3 py-2 text-left hover:bg-muted">
                  <span className="min-w-0 flex-1"><span className="block break-words font-medium">{l.description}</span><span className="num block text-xs text-muted-foreground">{l.quantity} × {l.unitPrice}</span></span>
                  <span className="num font-semibold">{l.total}</span>
                  <Pencil className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              </li>
            );
            return (
            <li key={i} onFocusCapture={() => openLine(i)} className="rounded-xl bg-muted/60 p-3">
              <div className="mb-1 flex items-center justify-between">
                <span aria-hidden className="text-xs text-muted-foreground">Item {i + 1}</span>
                <button type="button" aria-label={`Remove line ${i + 1}`} onClick={() => { setEdited(true); setOpenLines(new Set()); setRows(rows.filter((_, n) => n !== i)); }} className="-my-2 -mr-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-bad"><X className="size-4" aria-hidden /></button>
              </div>
              <input aria-label={`Line ${i + 1} description`} className={fieldClass} maxLength={MAX_DESC_CHARS} value={l.description} onChange={(ev) => editRow(i, "description", ev.target.value)} />
              <div className="mt-2 grid grid-cols-3 gap-2 [&_input]:px-2.5">
                {([["quantity", "Qty"], ["unitPrice", "Unit price"], ["total", "Line total"]] as const).map(([k, name]) => (
                  <label key={k} className="min-w-0"><span className="mb-1 flex items-center justify-between gap-1 whitespace-nowrap text-xs text-muted-foreground">{name}<TagChip tag={!reconciled && tagOf(fieldKey(i, k)) === "verified" ? undefined : tagOf(fieldKey(i, k))} /></span><input ref={(el) => { refs.current[fieldKey(i, k)] = el; }} data-field={fieldKey(i, k)} aria-label={`Line ${i + 1} ${k === "unitPrice" ? "unit price" : k}`} inputMode="decimal" className={cn(fieldClass, "num text-right", uncertain.has(fieldKey(i, k)) && "ring-2 ring-warn-line")} value={l[k]} onKeyDown={onFieldKey(fieldKey(i, k))} onChange={(ev) => editRow(i, k, ev.target.value)} /></label>
                ))}
              </div>
              <LineConfidence row={l} reconciled={reconciled} onFix={(k, value) => editRow(i, k, value)} line={i + 1} />
              {swaps.filter((s) => s.rows.includes(i)).map((s) => <p key={s.kind} data-testid="column-swap" className="mt-1.5 text-xs text-warn">{s.message}</p>)}
              {proofs[i]?.source && (checkLine(l, reconciled).confidence !== "high" || foot.diagnoses.some((d) => d.line === i) || swaps.some((s) => s.rows.includes(i))) && <p data-testid="line-source" className="mt-1 text-xs break-words text-muted-foreground">Read from{proofs[i].page ? ` page ${proofs[i].page}` : ""}: <code className="text-foreground">{proofs[i].source}</code></p>}
              {foot.diagnoses.filter((d) => d.line === i).map((d, n) => (
                <p key={n} data-testid="cross-foot" className={cn("mt-1.5 text-xs", d.kind === "ocr_glitch" || d.kind === "wrapped_line" ? "text-warn" : "text-bad")}>{d.message}{d.repair && <button type="button" onClick={() => applyFix(d.repair!)} className="ml-2 min-h-9 cursor-pointer font-semibold text-primary hover:underline">{d.repair.why === "merge" ? "Merge lines" : `Fix to ${d.repair.to}`}</button>}</p>
              ))}
            </li>
            );
          })}</ul>
          {edited && <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-3"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" checked={recalc} onChange={(ev) => setRecalc(ev.target.checked)} />Recalculate subtotal and fees from these lines (leave off to check the bill&apos;s own figures)</label>}
          {!rowsOk && <p role="alert" className="mt-2 text-bad">Keep at least one line, each with a description and valid numbers.</p>}
        </section>
      )}
      {e.rawText && <details className="mb-3 text-sm"><summary className="min-h-9 cursor-pointer font-medium text-primary">Show the text that was read</summary><pre className="mt-1 max-h-60 overflow-auto rounded-md border border-line bg-card p-3 text-xs whitespace-pre-wrap">{e.rawText}</pre></details>}
      {rows.length > 0 && (
        <p role="status" data-testid="reconcile" className={cn("mb-3 flex items-start gap-2 rounded-lg px-3 py-2 text-sm ring-1", reconciled ? "bg-ok-bg text-ok ring-ok-line" : rec.status !== "na" ? "bg-warn-bg text-warn ring-warn-line" : "bg-muted text-muted-foreground ring-line")}>
          {reconciled ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />}
          <span>{rec.status === "ok" && !reconciled ? "Unreconciled: the lines, tax and total differ by a small amount." : rec.message}{rec.dateProblem ? ` ${rec.dateProblem}` : ""}{reconciled ? " That is a good sign, not a guarantee: still check the vendor and dates." : ""}{taxBasis && taxBasis.basis === "mixed" ? ` ${taxBasis.message}` : ""}</span>
        </p>
      )}
      {(gap || hardPhoto || swapped) && !e.isCredit && (
        <div data-testid="review-hold" className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn ring-1 ring-warn-line">
          <p className="tabular-nums">{gap ? `The total is off by exactly ${gap}. Fix the line that differs, or tick below.` : hardPhoto ? "This photo was hard to read. Compare the figures with the bill." : "Some figures look like they are in the wrong column. Fix them, or tick below."} Until then the bill is marked “Needs quick review” and no overcharge is claimed.</p>
          <label className="mt-1 flex min-h-11 cursor-pointer items-center gap-3"><input type="checkbox" checked={printed} onChange={(ev) => setPrintedFor(ev.target.checked ? figureKey : "")} className="size-5 shrink-0 accent-[var(--primary)]" />The bill really prints these figures</label>
        </div>
      )}
      <div className="grid grid-cols-2 items-start gap-3">
        <div className="min-w-0 max-sm:col-span-2"><Field label="Vendor" htmlFor="rv-vendor" flagged={flagged("vendorName")}><input id="rv-vendor" onFocus={() => setFocus("vendorName")} list="rv-vendors" autoComplete="off" className={fieldClass} value={v.vendorName} onChange={set("vendorName")} /><datalist id="rv-vendors">{[...new Set(knownVendors)].map((n) => <option key={n} value={n} />)}</datalist></Field>
          {vendorHint && <p className="mt-1 text-xs text-muted-foreground" data-testid="vendor-suggestion">Did you mean <strong className="font-semibold text-ink">{vendorHint}</strong>? <button type="button" className="min-h-9 cursor-pointer font-medium text-primary hover:underline" onClick={() => setV({ ...v, vendorName: vendorHint })}>Use this name</button></p>}</div>
        <div className="min-w-0 max-sm:col-span-2"><Field label="Invoice number" htmlFor="rv-number" flagged={flagged("number")}><input id="rv-number" onFocus={() => setFocus("number")} className={fieldClass} value={v.number} onChange={set("number")} placeholder="Optional" /></Field></div>
        <div className="min-w-0"><Field label="Invoice date" htmlFor="rv-date" flagged={flagged("date")}><input id="rv-date" onFocus={() => setFocus("date")} className={fieldClass} value={v.date} onChange={set("date")} placeholder="Blank = today" /><DateHint read={dRead} flagged={flagged("date")} onPick={(iso) => setV({ ...v, date: iso })} /></Field></div>
        <div className="min-w-0"><Field label="Due date" htmlFor="rv-due" flagged={flagged("dueDate")}><input id="rv-due" onFocus={() => setFocus("dueDate")} className={fieldClass} value={v.dueDate} onChange={set("dueDate")} placeholder="Blank = +30 days" /><DateHint read={dueRead} flagged={flagged("dueDate")} onPick={(iso) => setV({ ...v, dueDate: iso })} /></Field></div>
        <div className="min-w-0"><Field label="Currency" htmlFor="rv-currency" flagged={flagged("currency")}><SelectMenu id="rv-currency" label="Currency" value={v.currency} searchable options={CURRENCIES.map((c) => ({ value: c, label: `${currencyName(c)} (${c})` }))} onChange={(currency) => setV({ ...v, currency })} /></Field></div>
        <div className="min-w-0"><Field label={`Total (${v.currency})`} htmlFor="rv-total" flagged={flagged("total")}><input id="rv-total" onFocus={() => setFocus("total")} inputMode="decimal" className={fieldClass} value={v.total} onChange={set("total")} /></Field></div>
      </div>
      {focus && e.rawText && <p data-testid="source-snippet" aria-live="polite" className="mt-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">{snippet ? <>Read from: <code className="break-words whitespace-pre-wrap text-foreground">{snippet.before}<mark className={cn("rounded px-0.5 text-foreground", snippet.unsure ? "bg-warn-bg ring-1 ring-warn-line" : "bg-primary/15")}>{snippet.match}</mark>{snippet.after}</code></> : "This value is not in the text word for word, so there is no source line to show. Compare it with the bill by eye."}</p>}
      {focus && <p data-testid="provenance-tier" data-tier={prov[focus].tier} className="mt-1 text-xs text-muted-foreground"><span className="font-medium text-foreground">{TIER_LABEL[prov[focus].tier]}.</span> {prov[focus].why}</p>}
      <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 text-sm"><input type="checkbox" checked={medical} onChange={(ev) => setMedical(ev.target.checked)} className="size-5 shrink-0 accent-[var(--primary)]" /><span>This is a medical bill (extra checks, and never marked clear to pay automatically)</span></label>
      {toCheck.length > 0 && (
        <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-3 text-sm">
          <input type="checkbox" checked={checked} onChange={(ev) => setChecked(ev.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" />
          <span>I checked the highlighted fields ({toCheck.map((k) => LABELS[k]).join(", ")}) and they match my invoice.</span>
        </label>
      )}
      {currencyAssumed && (
        <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 text-sm"><input type="checkbox" checked={false} onChange={() => setConfirmedCurrency(v.currency)} className="size-5 shrink-0 accent-[var(--primary)]" /><span>This bill is in {v.currency}. It does not say so clearly, so please confirm.</span></label>
      )}
      {missing.length > 0 && <p role="status" data-testid="medical-missing" className="mt-2 text-sm text-warn">A medical bill needs these from you before it can be checked: {missing.join(", ")}.</p>}
      {!ready && !missing.length && <p role="status" data-testid="why-not-yet" className="mt-2 text-sm text-warn">Before this can be checked: {[
        !v.vendorName.trim() && "enter the vendor", !dateOk && "fix the invoice date", !dueOk && "fix the due date", !isCurrency(v.currency) && "choose a currency",
        (!isValidDecimal(totalClean) || (totalClean.startsWith("-") && !e.total.startsWith("-"))) && "enter the total as a number", !rowsOk && "fix the line items", !checked && "tick the box above",
      ].filter(Boolean).join(", ")}.</p>}
      <div className="mt-3 flex justify-end"><Button type="button" variant="primary" disabled={!ready || done} onClick={() => { if (!ready || done) return; setDone(true); clearDraft(); onConfirm(finish()); }}>{done ? "Checking…" : "Check this bill"}</Button></div>
    </form>
  );
}


/** A date such as 03/04/2026 with nothing in the file to say which part is the month: the user says, and nothing is assumed. */
function DateOrderForm({ q, onPick }: { q: NonNullable<CsvAnalysis["dates"]>; onPick: (order: DateOrder) => void }) {
  const [first, second, year] = q.example.split("/").map(Number);
  const read = (day: number, month: number) => new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const choices: [DateOrder, string][] = [["dmy", read(first, second)], ["mdy", read(second, first)]];
  if (q.usual === "mdy") choices.reverse();
  return (
    <div className="mt-3 rounded-md border border-warn-line bg-warn-bg/40 p-4">
      <p className="mb-1 text-sm font-medium">Which date is {q.example}?</p>
      <p className="mb-3 text-sm text-muted-foreground">No date in this {q.layout} file shows whether the day or the month comes first. Your answer is used for later {q.layout} files that don’t show it either.</p>
      <div className="flex flex-wrap gap-2">{choices.map(([order, label]) => <Button key={order} type="button" className="min-h-11" onClick={() => onPick(order)}>{label}</Button>)}</div>
    </div>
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
          <Field key={f.key} label={`${f.label}${neededKeys(map).includes(f.key) ? " (needed)" : ""}`} htmlFor={`map-${f.key}`}>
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
