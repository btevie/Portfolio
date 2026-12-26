import { MAX_INPUT_CHARS } from "./limits";
import { assertFileSize, HARD_MAX_PDF_PAGES, withDeadline } from "./deadline";
import { canonicalizeText, HIDDEN_TEXT_NOTE, hasSuspiciousHidden } from "./sanitize";
import type { Currency } from "../types";
import { parseCsv, parseText } from "./parsers";
import { absoluteAmounts, isCreditDocument } from "./credit";
import { parseEmlSandboxed } from "./sandbox-parser";
import { pdfLinesToText } from "./pdf-layout";
import { stitchPages } from "./stitch-pages";
import { hasTextLayer, MAX_PDF_PAGES, PdfPageLimitError, pdfToImages, readPdf, type PdfRead } from "./pdf";
import { segmentPdf } from "./multi-invoice";
import { analyzePages, groupLabel, missingPageNote, type PdfInvoiceGroup } from "./pdf-pages";
import { crossCheckEInvoice, xcheckNotes } from "./einvoice-xcheck";
import { crossCheckLines, type DualCheck } from "./dual-source";
import { layerNotes, type LayerRisk } from "./text-layer-guard";
import { pickInvoiceXml } from "../ingest/hybrid-pdf";
import { withBoundLines } from "./column-bind";
import { ocrRead } from "./ocr";
import { crossChecked, needsSecondReading } from "./cross-modal";
import { applyArithmeticRepair } from "./ocr-arithmetic";
import { decimalShiftFlags } from "./ocr-guards";
import { findContractEnd } from "../contract-end";
import { lastOcrRepairs } from "./ocr-clean";
import { reconcile } from "./reconcile";
import { quarantineReason } from "./quarantine";
import { SCAN_HOLD_DPI, textlessPages } from "./capture-quality";
import { holdOnAnchors } from "./critical-anchors";
import { layoutPrint, metadataAdvisories } from "./reissue-signals";
import { isMedicalText } from "./medical-text";
import { MAX_PAYLOAD_CHARS } from "../niche/types";
import { eInvoiceToExtracted, looksLikeEInvoice, parseEInvoice } from "../audit/domains/einvoice";
import { statementToText } from "./statement";
import { isLocalAiOn, localAiEnrich } from "./local-ai";
import { MAX_TEXT_CHARS, type ExtractedInvoice, type ExtractionInput } from "./types";

/** Credit notes are read like invoices with positive amounts, then flagged so they are tracked instead of audited. */
let lastText = ""; // what was read, kept for the optional local-AI step
function withCredit(text: string, parse: (t: string) => ExtractedInvoice, about = text): ExtractedInvoice {
  lastText = text;
  if (!isCreditDocument(about)) return parse(text);
  return { ...parse(absoluteAmounts(text)), isCredit: true };
}

/** Text read by OCR can have a wrong digit or letter, so every field must be confirmed by the person before it is audited. */
const confirmAll = (e: ExtractedInvoice): ExtractedInvoice => ({ ...applyArithmeticRepair(e), lowConfidence: [...new Set([...(e.lowConfidence ?? []), "vendorName", "number", "date", "dueDate", "total", "currency"])] as ExtractedInvoice["lowConfidence"] });
const IMAGE = /\.(png|jpe?g|webp)$/i;

/**
 * Never silently guess a digit. Say which amounts the clean-up had to repair, and when the total read from the photo does not
 * add up from the lines, say so: the arithmetic is the check that catches a misread digit, so a miss is routed to the person.
 */
function flagOcrDoubts(r: ExtractedInvoice): ExtractedInvoice {
  const notes = [...(r.notes ?? [])];
  for (const x of [...new Map(lastOcrRepairs.map((r) => [`${r.before}>${r.after}`, r])).values()].slice(0, 5)) notes.push(`A smudged digit was repaired: "${x.before}" was read as "${x.after}". Check it against the original.`);
  const rec = reconcile(r);
  if (rec.status === "off") notes.push(`The total read from the photo (${r.total}) doesn't match the lines (${rec.expected}). A digit may be misread: check the total and each amount.`);
  // A decimal point one or two places off, or a total column read one row out, balances nowhere else: name the line so the person checks it. Figures are never changed here.
  const subtotal = r.subtotalCalculated || !r.subtotal ? undefined : r.subtotal;
  for (const f of decimalShiftFlags(r.lines, r.currency, { subtotal, total: r.total, expectedTotal: rec.expected }).slice(0, 5)) notes.push(f.detail);
  return notes.length ? { ...r, notes } : r;
}

/** What a photo gave us when the usual reader found nothing it could use: keep the OCR text's total, say so, and ask for confirmation. */
function parseOcr(text: string, rows: string[], cur: Currency, bound?: string[]): ExtractedInvoice {
  // Statements (utility bills and the like) are read by column position first: that reader only answers when the charges add up to the stated amount.
  const st = rows.length ? statementToText(rows) : null;
  if (st) { try { const r = confirmAll(parseText(st.text, cur, "ocr")); return flagOcrDoubts({ ...r, notes: [...(r.notes ?? []), ...st.notes] }); } catch { /* fall back to the general reader */ } }
  try {
    const general = flagOcrDoubts(confirmAll(withCredit(text, (t) => parseText(t, cur, "ocr"))));
    // The lines read in order do not add up to the total: read them again by the column each figure sits under, and keep that only if it does.
    if (bound?.length && reconcile(general).status === "off") {
      try {
        const anchored = withCredit(withBoundLines(text, bound), (t) => parseText(t, cur, "ocr"));
        if (reconcile(anchored).status === "ok") return flagOcrDoubts(confirmAll({ ...anchored, notes: [...(anchored.notes ?? []), "The item lines were read by the column each figure sits under, because reading them in order did not add up."] }));
      } catch { /* the in-order read stands */ }
    }
    return general;
  } catch (e) {
    if (!(e instanceof Error) || !/line items or a total/.test(e.message)) throw e;
    throw new Error("The photo was read, but no amounts could be matched to a bill (read: \"" + text.replace(/\s+/g, " ").trim().slice(0, 80) + "…\"). Try a straighter, closer photo of the page with the figures, or paste the text.");
  }
}

/** Rows the reads of one image contradict each other on go to the person, named. No figure is chosen for them by blending. */
const withDisputed = (e: ExtractedInvoice, rows?: string[]): ExtractedInvoice => (rows?.length ? { ...e, lowConfidence: [...new Set([...e.lowConfidence, "total" as const])], notes: [...rows.slice(0, 5).map((r) => `Two reads of the image disagree on the amount in "${r.slice(0, 80)}". Check it against the original.`), ...(e.notes ?? [])] } : e);

/** A doubt about the photo comes first: it is why every figure below needs checking. */
const withPhotoWarnings = (e: ExtractedInvoice, warnings?: string[]): ExtractedInvoice => (warnings?.length ? { ...e, notes: [...warnings, ...(e.notes ?? [])], held: [...new Set([...(e.held ?? []), "currency" as const])], lowConfidence: [...new Set([...e.lowConfidence, "currency" as const])] } : e);

const unreadNote = (pages: number[]) => `Held for review: page ${pages.join(", ")} has no selectable text (a scan or a picture), so anything charged there was not read.`;

/** A scanned PDF: how sharp the scan inside it really is, and what the file says about itself. */
function withScanSignals(e: ExtractedInvoice, r: PdfRead): ExtractedInvoice {
  const advisories = metadataAdvisories(r.meta), low = r.scanDpi !== undefined && r.scanDpi < SCAN_HOLD_DPI;
  const out = advisories.length ? { ...e, advisories } : e;
  return low ? withPhotoWarnings(out, [`Held for review: this scan is only about ${r.scanDpi} DPI, so decimal points and minus signs may be unreliable. Rescan at 300 DPI if you can.`]) : out;
}

/** What the PDF file itself says: unread pages are a reason to confirm; dates, tools and layout are advice only. */
function withPdfSignals(e: ExtractedInvoice, r: PdfRead): ExtractedInvoice {
  const unread = textlessPages(r.pages), advisories = metadataAdvisories(r.meta), print = layoutPrint(r.pageLines);
  const out = { ...e, ...(print ? { layoutPrint: print } : {}), ...(advisories.length ? { advisories } : {}) };
  return unread.length ? { ...out, notes: [unreadNote(unread), ...(out.notes ?? [])], held: [...new Set([...(out.held ?? []), "total" as const])], lowConfidence: [...new Set([...out.lowConfidence, "total" as const])] } : out;
}

/** What the page hides or shows differently from what is read. A serious one means the total has to be confirmed. */
function withRisks(e: ExtractedInvoice, risks: readonly LayerRisk[]): ExtractedInvoice {
  if (!risks.length) return e;
  return { ...e, notes: [...layerNotes(risks), ...(e.notes ?? [])], lowConfidence: highRisk(risks) ? [...new Set([...e.lowConfidence, "total" as const])] : e.lowConfidence };
}

/** The pages of a PDF are read once, however many steps look at them. */
const pdfReads = new WeakMap<ArrayBuffer, Promise<PdfRead>>();
function readPdfOnce(data: ArrayBuffer): Promise<PdfRead> {
  let p = pdfReads.get(data);
  if (!p) { p = withDeadline(readPdf(data, HARD_MAX_PDF_PAGES), "PDF"); pdfReads.set(data, p); p.catch(() => pdfReads.delete(data)); }
  return p;
}
const visibleText = (lines: string[]) => canonicalizeText(pdfLinesToText(lines));
/** The pages of one invoice as a single table. */
const stitchedText = (pageLines: string[][]) => pdfLinesToText(stitchPages(pageLines).lines);
const dualNotes = (c: DualCheck) => c.items.filter((i) => i.status === "mismatch").map((i) => `Check this first: ${i.note}`);
const highRisk = (r: readonly LayerRisk[]) => r.some((x) => x.level === "high");

/** One invoice in a PDF is read like any other; each group of pages may hold at most MAX_PDF_PAGES. */
function assertPageLimit(groups: PdfInvoiceGroup[]) {
  if (groups.some((g) => g.pages.length > MAX_PDF_PAGES)) throw new PdfPageLimitError(`This PDF has more than ${MAX_PDF_PAGES} pages. Export it as a CSV or paste the invoice text so no line items are missed.`);
}

/** The extra checks a PDF's own structure gives: pages that are missing from an invoice that says how long it is. Each one is also a reason to confirm the total. */
function withPageNotes(e: ExtractedInvoice, g: PdfInvoiceGroup, index = 0, count = 1): ExtractedInvoice {
  const note = missingPageNote(g, index, count);
  return note ? { ...e, notes: [note, ...(e.notes ?? [])], lowConfidence: [...new Set([...e.lowConfidence, "total" as const])] } : e;
}

/**
 * A PDF that carries its own invoice data (Factur-X / ZUGFeRD): the XML is exact, so it is read instead of the page, and compared with
 * what the page shows. Returns null when the PDF has no invoice XML, or the XML cannot be read (the page is read instead, and says so).
 */
function readHybrid(r: PdfRead): ExtractedInvoice | null {
  const hit = pickInvoiceXml(r.attachments);
  if (!hit) return null;
  const visible = visibleText(r.pageLines.flat());
  try {
    const inv = parseEInvoice(hit.xml);
    const check = crossCheckEInvoice(inv, visible), lines = crossCheckLines(inv, visible);
    const out = eInvoiceToExtracted(inv);
    lastText = "";
    return {
      ...out, ...(hit.xml.length <= MAX_PAYLOAD_CHARS ? { payloads: [{ kind: "einvoice" as const, text: hit.xml, name: hit.name.slice(0, 200) }] } : {}), method: "pdf", rawText: visible.slice(0, MAX_TEXT_CHARS),
      notes: [`Read from the invoice XML inside this PDF (${hit.name}): the amounts are exact, not read from the page.`, ...xcheckNotes(check), ...dualNotes(lines), ...layerNotes(r.risks), ...(out.notes ?? []).slice(1)],
      lowConfidence: check.status === "mismatch" || lines.status === "mismatch" || highRisk(r.risks) ? [...new Set([...out.lowConfidence, "total" as const])] : out.lowConfidence,
    };
  } catch (e) {
    mailWarnings = [...mailWarnings, `This PDF carries invoice XML (${hit.name}) that could not be read${e instanceof Error ? `: ${e.message}` : ""}. The page was read instead.`];
    return null;
  }
}

/** Large or doubtful bills are also read from a picture of the page, and a disagreement goes to review. */
async function secondRead(read: ExtractedInvoice, risks: number, data: ArrayBuffer): Promise<ExtractedInvoice> {
  if (typeof document === "undefined" || !needsSecondReading(read, risks)) return read;
  try {
    const seen = await ocrRead(await withDeadline(pdfToImages(data, Math.min(HARD_MAX_PDF_PAGES, 5)), "PDF"));
    return crossChecked(read, seen.text);
  } catch {
    return { ...read, notes: [...(read.notes ?? []), "A second reading of the page did not finish, so this bill was read from its text only."] };
  }
}

/** A PDF with a text layer is read directly; a scan is drawn and read with OCR, then every field must be confirmed. */
async function extractPdf(data: ArrayBuffer, cur: Currency): Promise<ExtractedInvoice> {
  // The same size and time limits as a PDF dropped directly: an attachment inside an email is just as untrusted.
  assertFileSize(data.byteLength);
  const r = await readPdfOnce(data);
  const hybrid = readHybrid(r);
  if (hybrid) return hybrid;
  if (hasTextLayer(r.pages)) {
    const groups = analyzePages(r.pages);
    assertPageLimit(groups);
    if (groups.length > 1) throw new Error(`This PDF holds ${groups.length} invoices (${groups.map(groupLabel).join("; ")}). Add it on the Check a bill screen to check each one on its own.`);
    const text = stitchedText(r.pageLines);
    const read = { ...withPageNotes(withCredit(canonicalizeText(text), (t) => parseText(t, cur, "pdf")), groups[0]), rawText: text.slice(0, MAX_TEXT_CHARS), pages: r.pages };
    return secondRead(withPdfSignals(withRisks(read, r.risks), r), r.risks.length, data);
  }
  const o = await ocrRead(await withDeadline(pdfToImages(data, Math.min(HARD_MAX_PDF_PAGES, 5)), "PDF"));
  return withScanSignals(withPhotoWarnings(withDisputed({ ...parseOcr(canonicalizeText(o.text), o.rows, cur, o.bound), ocrConfidence: o.confidence }, o.disputed), o.warnings), r);
}

export interface PdfPart { label: string; pages: number[]; text: string; notes: string[]; incomplete: boolean }

/**
 * When one PDF holds several invoices, the text of each, so every invoice is checked on its own. Null for a PDF with one invoice, a scan,
 * or a hybrid invoice (its XML describes exactly one). A part is incomplete when its own page numbers say a page is missing.
 */
export async function splitPdfInvoices(data: ArrayBuffer): Promise<PdfPart[] | null> {
  assertFileSize(data.byteLength);
  let r: PdfRead;
  try { r = await readPdfOnce(data); } catch (e) { if (e instanceof PdfPageLimitError) throw e; return null; } // the normal reader words every other failure
  const xml = pickInvoiceXml(r.attachments);
  if (xml) { try { parseEInvoice(xml.xml); return null; } catch { /* unreadable XML: the page is read instead, so it can still be split */ } }
  if (!hasTextLayer(r.pages)) return null;
  const seg = segmentPdf(r.pages), groups = seg.segments.map((s) => s.group);
  if (groups.length < 2) return null;
  assertPageLimit(groups);
  const unread = textlessPages(r.pages);
  return groups.map((g, i) => {
    const note = missingPageNote(g, i, groups.length);
    return { label: groupLabel(g), pages: g.pages, text: canonicalizeText(stitchedText(g.pages.map((n) => r.pageLines[n - 1]))), notes: [`${groupLabel(g)}: one of ${groups.length} invoices found in this file.`, ...(seg.summaryPages.length ? [`Page ${seg.summaryPages.join(", ")} is a statement summary that repeats these invoices; it was left out so nothing is counted twice.`] : []), ...(note ? [note] : []), ...(unread.length ? [unreadNote(unread)] : [])], incomplete: !!note || unread.length > 0 };
  });
}

/** Default extractor: real parsing for CSV, pasted text and PDFs with a text layer; anything else is refused. It never invents figures. */
/** One extraction at a time: `lastText` is shared state, so overlapping calls could hand one bill's text to another's fallback. */
let queue: Promise<unknown> = Promise.resolve();
export function extractInvoice(input: ExtractionInput, ctx: { defaultCurrency: Currency; medical?: boolean }): Promise<ExtractedInvoice> {
  const run = queue.then(() => extractOne(input, ctx));
  queue = run.catch(() => undefined);
  return run;
}

/** Warnings about the email being read (suspicious links, hidden text), added to whatever that email produced. */
let mailWarnings: string[] = [];

async function extractOne(input: ExtractionInput, ctx: { defaultCurrency: Currency; medical?: boolean }): Promise<ExtractedInvoice> {
  lastText = ""; mailWarnings = [];
  {
    const core = await extractCore(input, ctx);
    // Figures read exactly from a CSV or an invoice's own XML are not second-guessed against page text.
    const read = core.method === "csv" || core.payloads ? core : holdOnAnchors(core, core.rawText ?? lastText);
    // Before anything is audited: merged documents are refused, not reconciled. A CSV has its own one-currency-per-bill rule.
    const text = read.method === "csv" ? "" : read.rawText ?? lastText;
    const refused = text ? quarantineReason(unquoted(text), Boolean(ctx.medical || read.medical || isMedicalText(text))) : null;
    if (refused) throw new Error(refused);
    const hidden = [input.kind === "text" ? input.text : input.text ?? "", read.rawText ?? ""].some(hasSuspiciousHidden);
    const notes = [...new Set([...(hidden ? [HIDDEN_TEXT_NOTE] : []), ...mailWarnings, ...(read.notes ?? [])])];
    const out = notes.length ? { ...read, notes } : read;
    const contractEnd = out.contractEnd ?? findContractEnd(lastText);
    const base = contractEnd ? { ...out, contractEnd } : out;
    // Opt-in (Settings): after the figures are read, a local model may reword descriptions and propose rates. It cannot touch an amount.
    if (!isLocalAiOn() || !lastText.trim()) return base;
    try { return await localAiEnrich(lastText, base); } catch { return base; }
  }
}

/** Without the lines quoted from an earlier message: they say nothing about whether this one is a credit note. */
const unquoted = (t: string) => t.split("\n").filter((l) => !l.trimStart().startsWith(">")).join("\n");

async function extractCore(input: ExtractionInput, ctx: { defaultCurrency: Currency }): Promise<ExtractedInvoice> {
  if (input.kind === "text") {
    if (input.text.length > MAX_TEXT_CHARS) throw new Error(`Pasted text is longer than ${MAX_TEXT_CHARS.toLocaleString()} characters.`);
    return { ...withCredit(canonicalizeText(input.text), (t) => parseText(t, ctx.defaultCurrency)), rawText: input.text };
  }
  if (input.name.toLowerCase().endsWith(".xml")) {
    // XRechnung, UBL and ZUGFeRD / Factur-X files carry exact figures: they are parsed, not read, and never sent anywhere.
    const xml = input.text ?? "";
    if (!looksLikeEInvoice(xml)) throw new Error("This XML is not a UBL, XRechnung or ZUGFeRD / Factur-X invoice.");
    lastText = "";
    return { ...eInvoiceToExtracted(parseEInvoice(xml)), ...(xml.length <= MAX_PAYLOAD_CHARS ? { payloads: [{ kind: "einvoice" as const, text: xml, name: input.name.slice(0, 200) }] } : {}) };
  }
  if (input.name.toLowerCase().endsWith(".csv") && (input.text ?? "").length > MAX_INPUT_CHARS) throw new Error("This CSV is too large to read safely. Split it into smaller files.");
  if (input.name.toLowerCase().endsWith(".csv")) return withCredit(canonicalizeText(input.text ?? ""), (t) => parseCsv(t, ctx.defaultCurrency));
  if (input.name.toLowerCase().endsWith(".eml") && input.data) {
    // A saved email: use its PDF attachment if there is one, otherwise the text of the message itself.
    assertFileSize(input.data.byteLength);
    const mail = await withDeadline(parseEmlSandboxed(input.data), "email");
    mailWarnings = mail.warnings ?? [];
    if (mail.pdfs[0]) return extractPdf(mail.pdfs[0].data, ctx.defaultCurrency);
    if (mail.billLines?.length) {
      // A billing table in the HTML: its cells are read as columns, with the labelled lines of the message around them.
      const labelled = mail.text.split("\n").filter((l) => /^[A-Za-z #./]{2,40}:\s*\S/.test(l.trim()) && !l.includes("|"));
      const sender = /^\s*"?([^"<@]{2,80}?)"?\s*</.exec(mail.from)?.[1];
      const text = canonicalizeText([...(sender && !labelled.some((l) => /^\s*(vendor|from|supplier):/i.test(l)) ? [`Vendor: ${sender}`] : []), ...labelled, ...mail.billLines].join("\n")).slice(0, MAX_TEXT_CHARS);
      // The table keeps only labelled lines, so a "Credit invoice" heading is read from the whole message.
      try { const read = withCredit(text, (t) => parseText(t, ctx.defaultCurrency, "text"), `${unquoted(mail.text)}\n${text}`); return { ...read, lowConfidence: [...new Set([...read.lowConfidence, "vendorName" as const, "total" as const])] }; } catch { /* fall back to the message text */ }
    }
    if (!mail.text.trim()) {
      // The invoice may be a text or HTML file attached to the message: read it as the body.
      const att = mail.files?.find((f) => /\.(txt|html?)$/i.test(f.name));
      if (att) {
        const raw = new TextDecoder("utf-8", { fatal: false }).decode(att.data).slice(0, MAX_TEXT_CHARS * 4);
        mail.text = /\.html?$/i.test(att.name) ? raw.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ") : raw;
      }
    }
    if (!mail.text) throw new Error("This email has no readable text or PDF attachment. Save the invoice itself, or paste its text.");
    const body = canonicalizeText(mail.text).slice(0, MAX_TEXT_CHARS);
    try {
      return withCredit(body, (t) => parseText(t, ctx.defaultCurrency, "text"), unquoted(body));
    } catch (e) {
      // Email tables arrive as whitespace-separated rows, not "a | b | c": reshape them the way PDF text is, then try again.
      if (!(e instanceof Error) || !/No line items/.test(e.message)) throw e;
      // The reshaping drops a "Credit invoice" heading, so decide from the original body and keep the credit classification.
      const reshaped = pdfLinesToText(body.split("\n"));
      if (isCreditDocument(unquoted(body))) return { ...parseText(absoluteAmounts(reshaped), ctx.defaultCurrency, "text"), isCredit: true };
      return withCredit(reshaped, (t) => parseText(t, ctx.defaultCurrency, "text"), unquoted(reshaped));
    }
  }
  if (input.name.toLowerCase().endsWith(".pdf") && input.data) {
    assertFileSize(input.data.byteLength); // before the try: a too-large file must say so, not "could not be opened"
    let r: PdfRead;
    try {
      r = await readPdfOnce(input.data);
    } catch (e) {
      if (e instanceof PdfPageLimitError) throw e;
      // A PDF pdf.js cannot open at all (encrypted or corrupt) is refused. Overbill never shows made-up figures for a real file.
      throw new Error("This PDF could not be opened (it may be password-protected or damaged). Remove the password and try again, or paste the text or use a CSV.");
    }
    const hybrid = readHybrid(r);
    if (hybrid) return hybrid;
    if (!hasTextLayer(r.pages)) {
      // A scan: draw the pages and read them with OCR, then insist on confirmation.
      const scanned = await ocrRead(await withDeadline(pdfToImages(input.data, Math.min(HARD_MAX_PDF_PAGES, 5)), "PDF"));
      return withScanSignals(withPhotoWarnings(withDisputed({ ...parseOcr(canonicalizeText(scanned.text), scanned.rows, ctx.defaultCurrency, scanned.bound), ocrConfidence: scanned.confidence, rawText: scanned.text.slice(0, MAX_TEXT_CHARS) }, scanned.disputed), scanned.warnings), r);
    }
    // The file opened: anything wrong with its contents is the user's to fix, so it must never be replaced by demo data.
    const groups = analyzePages(r.pages);
    assertPageLimit(groups);
    if (groups.length > 1) throw new Error(`This PDF holds ${groups.length} invoices (${groups.map(groupLabel).join("; ")}). Add it on the Check a bill screen to check each one on its own.`);
    const text = stitchedText(r.pageLines);
    const read = withRisks(withPdfSignals(withPageNotes({ ...withCredit(canonicalizeText(text), (t) => parseText(t, ctx.defaultCurrency, "pdf")), rawText: text.slice(0, MAX_TEXT_CHARS), pages: r.pages }, groups[0]), r), r.risks);
    return secondRead(read, r.risks.length, input.data);
  }
  if (IMAGE.test(input.name) && input.data) {
    const pages = [{ name: input.name, data: input.data }, ...(input.more ?? [])];
    for (const p of pages) assertFileSize(p.data.byteLength);
    const o = await ocrRead(pages.map((p) => new Blob([p.data], { type: /\.png$/i.test(p.name) ? "image/png" : /\.webp$/i.test(p.name) ? "image/webp" : "image/jpeg" })));
    return withPhotoWarnings(withDisputed({ ...parseOcr(canonicalizeText(o.text), o.rows, ctx.defaultCurrency, o.bound), ocrConfidence: o.confidence, rawText: o.text.slice(0, MAX_TEXT_CHARS) }, o.disputed), o.warnings);
  }
  throw new Error("This file type can't be read. Use a PDF, photo, CSV or saved email, or paste the text.");
}

export type { ExtractedInvoice } from "./types";
