import { MAX_INPUT_CHARS } from "./limits";
import { assertFileSize, HARD_MAX_PDF_PAGES, withDeadline } from "./deadline";
import { canonicalizeText } from "./sanitize";
import type { Currency } from "../types";
import { parseCsv, parseText } from "./parsers";
import { absoluteAmounts, isCreditDocument } from "./credit";
import { parseEmlSandboxed } from "./sandbox-parser";
import { pdfLinesToText } from "./pdf-layout";
import { NoTextLayerError, PdfPageLimitError, pdfToImages, pdfToText } from "./pdf";
import { ocrRead } from "./ocr";
import { applyArithmeticRepair } from "./ocr-arithmetic";
import { findContractEnd } from "../contract-end";
import { lastOcrRepairs } from "./ocr-clean";
import { reconcile } from "./reconcile";
import { eInvoiceToExtracted, looksLikeEInvoice, parseEInvoice } from "../audit/domains/einvoice";
import { statementToText } from "./statement";
import { isLocalAiOn, localAiExtract, LocalAiSkipped } from "./local-ai";
import { MAX_TEXT_CHARS, type ExtractedInvoice, type ExtractionInput } from "./types";

/** Credit notes are read like invoices with positive amounts, then flagged so they are tracked instead of audited. */
let lastText = "", lastAbout: string | null = null; // what was read, and the part of it that decides whether it is a credit note (may be empty)
function withCredit(text: string, parse: (t: string) => ExtractedInvoice, about = text): ExtractedInvoice {
  lastText = text; lastAbout = about;
  if (!isCreditDocument(about)) return parse(text);
  return { ...parse(absoluteAmounts(text)), isCredit: true };
}

/** Text read by OCR can have a wrong digit or letter, so every field must be confirmed by the person before it is audited. */
const confirmAll = (e: ExtractedInvoice): ExtractedInvoice => ({ ...applyArithmeticRepair(e), lowConfidence: [...new Set([...(e.lowConfidence ?? []), "vendorName", "number", "date", "dueDate", "total"])] as ExtractedInvoice["lowConfidence"] });
const IMAGE = /\.(png|jpe?g|webp)$/i;

/**
 * Never silently guess a digit. Say which amounts the clean-up had to repair, and when the total read from the photo does not
 * add up from the lines, say so: the arithmetic is the check that catches a misread digit, so a miss is routed to the person.
 */
function flagOcrDoubts(r: ExtractedInvoice): ExtractedInvoice {
  const notes = [...(r.notes ?? [])];
  for (const x of lastOcrRepairs.slice(0, 5)) notes.push(`A smudged digit was repaired: "${x.before}" was read as "${x.after}". Check it against the original.`);
  const rec = reconcile(r);
  if (rec.status === "off") notes.push(`The total read from the photo (${r.total}) doesn't match the lines (${rec.expected}). A digit may be misread: check the total and each amount.`);
  return notes.length ? { ...r, notes } : r;
}

/** What a photo gave us when the usual reader found nothing it could use: keep the OCR text's total, say so, and ask for confirmation. */
function parseOcr(text: string, rows: string[], cur: Currency): ExtractedInvoice {
  // Statements (utility bills and the like) are read by column position first: that reader only answers when the charges add up to the stated amount.
  const st = rows.length ? statementToText(rows) : null;
  if (st) { try { const r = confirmAll(parseText(st.text, cur, "ocr")); return flagOcrDoubts({ ...r, notes: [...(r.notes ?? []), ...st.notes] }); } catch { /* fall back to the general reader */ } }
  try {
    return flagOcrDoubts(confirmAll(withCredit(text, (t) => parseText(t, cur, "ocr"))));
  } catch (e) {
    if (!(e instanceof Error) || !/line items or a total/.test(e.message)) throw e;
    throw new Error("The photo was read, but no amounts could be matched to a bill (read: \"" + text.replace(/\s+/g, " ").trim().slice(0, 80) + "…\"). Try a straighter, closer photo of the page with the figures, or paste the text.");
  }
}

/** A PDF with a text layer is read directly; a scan is drawn and read with OCR, then every field must be confirmed. */
async function extractPdf(data: ArrayBuffer, cur: Currency): Promise<ExtractedInvoice> {
  // The same size and time limits as a PDF dropped directly: an attachment inside an email is just as untrusted.
  assertFileSize(data.byteLength);
  try {
    return withCredit(canonicalizeText(await withDeadline(pdfToText(data), "PDF")), (t) => parseText(t, cur, "pdf"));
  } catch (e) {
    if (!(e instanceof NoTextLayerError)) throw e;
    const o = await ocrRead(await withDeadline(pdfToImages(data, Math.min(HARD_MAX_PDF_PAGES, 5)), "PDF"));
    return parseOcr(canonicalizeText(o.text), o.rows, cur);
  }
}

/** Default extractor: real parsing for CSV, pasted text and PDFs with a text layer; anything else is refused. It never invents figures. */
/** One extraction at a time: `lastText` is shared state, so overlapping calls could hand one bill's text to another's fallback. */
let queue: Promise<unknown> = Promise.resolve();
export function extractInvoice(input: ExtractionInput, ctx: { defaultCurrency: Currency }): Promise<ExtractedInvoice> {
  const run = queue.then(() => extractOne(input, ctx));
  queue = run.catch(() => undefined);
  return run;
}

/** Warnings about the email being read (suspicious links, hidden text), added to whatever that email produced. */
let mailWarnings: string[] = [];

async function extractOne(input: ExtractionInput, ctx: { defaultCurrency: Currency }): Promise<ExtractedInvoice> {
  lastText = ""; lastAbout = null; mailWarnings = [];
  try {
    const read = await extractCore(input, ctx);
    const out = mailWarnings.length ? { ...read, notes: [...mailWarnings, ...(read.notes ?? [])] } : read;
    const contractEnd = out.contractEnd ?? findContractEnd(lastText);
    return contractEnd ? { ...out, contractEnd } : out;
  } catch (e) {
    // Opt-in only (Settings): when the on-device reader fails on text it did read, a local AI model on this computer gets one try.
    const text = lastText;
    if (!isLocalAiOn() || !text.trim()) throw e;
    try {
      const ai = await localAiExtract(text);
      // Keep what the on-device read already established: a credit note stays a credit note.
      const kept = isCreditDocument(lastAbout ?? text) ? { ...ai, isCredit: true } : ai;
      return mailWarnings.length ? { ...kept, notes: [...mailWarnings, ...(kept.notes ?? [])] } : kept;
    } catch (err) { throw err instanceof LocalAiSkipped ? err : e; }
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
    return eInvoiceToExtracted(parseEInvoice(xml));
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
    let text: string | null = null;
    assertFileSize(input.data.byteLength); // before the try: a too-large file must say so, not "could not be opened"
    try {
      text = await withDeadline(pdfToText(input.data), "PDF");
    } catch (e) {
      if (e instanceof NoTextLayerError) {
        // A scan: draw the pages and read them with OCR, then insist on confirmation.
        const scanned = await ocrRead(await withDeadline(pdfToImages(input.data, Math.min(HARD_MAX_PDF_PAGES, 5)), "PDF"));
        return { ...parseOcr(canonicalizeText(scanned.text), scanned.rows, ctx.defaultCurrency), rawText: scanned.text.slice(0, MAX_TEXT_CHARS) };
      }
      if (e instanceof PdfPageLimitError) throw e;
      // A PDF pdf.js cannot open at all (encrypted or corrupt) is refused. Overbill never shows made-up figures for a real file.
      throw new Error("This PDF could not be opened (it may be password-protected or damaged). Remove the password and try again, or paste the text or use a CSV.");
    }
    // The file opened: anything wrong with its contents is the user's to fix, so it must never be replaced by demo data.
    if (text !== null) return { ...withCredit(canonicalizeText(text), (t) => parseText(t, ctx.defaultCurrency, "pdf")), rawText: text.slice(0, MAX_TEXT_CHARS) };
  }
  if (IMAGE.test(input.name) && input.data) {
    const type = /\.png$/i.test(input.name) ? "image/png" : /\.webp$/i.test(input.name) ? "image/webp" : "image/jpeg";
    assertFileSize(input.data.byteLength);
    const o = await ocrRead([new Blob([input.data], { type })]);
    return { ...parseOcr(canonicalizeText(o.text), o.rows, ctx.defaultCurrency), rawText: o.text.slice(0, MAX_TEXT_CHARS) };
  }
  throw new Error("This file type can't be read. Use a PDF, photo, CSV or saved email, or paste the text.");
}

export type { ExtractedInvoice } from "./types";
