/**
 * One door for every file type. `convertFile` looks at what a file really is (its name and its first bytes) and sends it to the right
 * reader on this device. What comes out is always something the bill reader already understands: a CSV, a PDF, a PNG/JPEG/WebP picture, a
 * saved email, an e-invoice XML, or text. Nothing is uploaded and nothing is guessed: a file that can't be read comes back as a plain-words reason.
 */
import { delimitedRows, looksDelimited, looksLikeStatement } from "../extraction/csv-infer";
import { docxToText, decodeText, htmlToText, looksUtf16le, plainToText, rtfToText } from "./documents";
import { convertImage, type Decoder, browserDecode } from "./images";
import { msgToEml } from "./msg";
import { readWorkbook, rowsToCsv, trimToTable } from "./sheets";
import { looksLikeOfx, looksLikeQif, ofxToStatement, qifToStatement } from "./statements";
import { camtToStatement, looksLikeCamt, looksLikeMt940, mt940ToStatement } from "./bank-formats";

export const SHEET_EXT = ["xlsx", "xlsm", "xls", "ods", "tsv"] as const;
export const STATEMENT_EXT = ["ofx", "qbo", "qif", "sta", "mt940", "940"] as const;
export const DOCUMENT_EXT = ["docx", "rtf", "txt", "html", "htm"] as const;
export const IMAGE_EXT = ["png", "jpg", "jpeg", "webp", "heic", "heif", "tif", "tiff", "bmp"] as const;
export const INTAKE_EXT = ["pdf", "csv", "xml", "eml", "msg", "zip", ...SHEET_EXT, ...STATEMENT_EXT, ...DOCUMENT_EXT, ...IMAGE_EXT] as const;
/** For the file picker. */
export const INTAKE_ACCEPT = INTAKE_EXT.map((e) => `.${e}`).join(",");
export const extOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";
export const isIntake = (name: string) => (INTAKE_EXT as readonly string[]).includes(extOf(name));

export const MAX_INTAKE_BYTES = 25 * 1024 * 1024;
const MIME: Record<string, string> = { pdf: "application/pdf", csv: "text/csv", xml: "application/xml", eml: "message/rfc822", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", txt: "text/plain" };
export const makeFile = (name: string, data: BlobPart) => new File([data], name, { type: MIME[extOf(name)] ?? "" });

export interface Converted {
  /** Ready for the bill reader (csv, pdf, png, jpg, webp, eml, xml). */
  files: File[];
  /** Documents read to text. Each becomes a pasted-style bill (several bills in one text are split by the caller). */
  texts: { name: string; text: string }[];
  /** Bank or card statements: sent to the payment check, not read as bills. */
  statements: { name: string; csv: string; rows: number }[];
  notes: string[];
  rejected: { name: string; reason: string }[];
}
const empty = (): Converted => ({ files: [], texts: [], statements: [], notes: [], rejected: [] });

/** A statement or an invoice list? Rows are the sheet's table, header first. */
function route(out: Converted, name: string, rows: string[][], origin: string, notes: string[] = []) {
  if (rows.length < 2) { out.rejected.push({ name, reason: `${origin} has no table of rows with a header line.` }); return; }
  out.notes.push(...notes);
  const csv = rowsToCsv(rows);
  if (looksLikeStatement(rows)) { out.statements.push({ name, csv, rows: rows.length - 1 }); return; }
  out.files.push(makeFile(`${name.replace(/\.[^.]+$/, "")}.csv`, csv));
}

/** Rows from an HTML table: Excel and web apps often save a web page under an .xls name. */
function htmlTableRows(html: string): string[][] {
  const rows: string[][] = [];
  for (const tr of html.slice(0, 2_000_000).split(/<tr\b/i).slice(1, 20_001)) rows.push(tr.split(/<t[dh]\b/i).slice(1, 61).map((c) => c.replace(/^[^>]*>/, "").split(/<\/t[dh]>/i)[0].replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&euro;/g, "€").replace(/\s+/g, " ").trim()));
  const w = Math.max(0, ...rows.map((r) => r.length));
  return rows.filter((r) => r.some(Boolean)).map((r) => [...r, ...Array(w - r.length).fill("")]);
}

export interface ConvertOptions { decode?: Decoder }

export async function convertFile(f: File, opts: ConvertOptions = {}): Promise<Converted> {
  const out = empty();
  const ext = extOf(f.name);
  const reject = (reason: string) => { out.rejected.push({ name: f.name, reason }); return out; };
  if (!isIntake(f.name)) return reject(`"${f.name}" isn't a type Overbill can read. Use a PDF, photo, spreadsheet (xlsx, xls, ods, csv), bank file (ofx, qbo, qif, camt xml, mt940), Word, RTF, text or web page, saved email (eml, msg) or ZIP.`);
  if (f.size === 0) return reject(`"${f.name}" is empty.`);
  if (f.size > MAX_INTAKE_BYTES) return reject(`"${f.name}" is larger than ${MAX_INTAKE_BYTES / 1024 / 1024} MB.`);
  try {
    const buf = await f.arrayBuffer();
    const head = new Uint8Array(buf, 0, Math.min(buf.byteLength, 2048));
    const isText = !head.includes(0) || (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff) || looksUtf16le(head);

    // A bank statement in ISO 20022 (camt) is XML too: tell it apart from an e-invoice by its root element.
    if (ext === "xml" && isText && looksLikeCamt(decodeText(buf).slice(0, 20_000))) { const s = camtToStatement(decodeText(buf)); out.statements.push({ name: f.name, csv: s.csv, rows: s.rows }); out.notes.push(...s.notes.map((n) => `${f.name}: ${n}`)); return out; }
    if (ext === "pdf" || ext === "xml" || ext === "eml" || ext === "zip") { out.files.push(f); return out; }
    if (ext === "msg") { out.files.push(makeFile(f.name.replace(/\.msg$/i, ".eml"), msgToEml(buf))); out.notes.push(`${f.name} was opened as an Outlook message on this device.`); return out; }

    if ((IMAGE_EXT as readonly string[]).includes(ext)) {
      const img = await convertImage(f.name, buf, opts.decode ?? browserDecode).catch((e: Error) => { if (["png", "jpg", "jpeg", "webp"].includes(ext) && /isn't a picture|not a picture/.test(e.message)) return null; throw e; });
      if (!img) { out.files.push(f); return out; } // the normal checks say what is wrong with it
      out.files.push(makeFile(img.name, img.data)); out.notes.push(...img.notes);
      return out;
    }

    if (ext === "docx") { const d = await docxToText(buf); out.texts.push({ name: f.name, text: d.text }); out.notes.push(...d.notes.map((n) => `${f.name}: ${n}`)); return out; }
    if (ext === "rtf") { const d = rtfToText(decodeText(buf)); out.texts.push({ name: f.name, text: d.text }); return out; }
    if (ext === "html" || ext === "htm") { const d = htmlToText(decodeText(buf)); out.texts.push({ name: f.name, text: d.text }); out.notes.push(...d.notes.map((n) => `${f.name}: ${n}`)); return out; }

    if (ext === "ofx" || ext === "qbo") { const s = ofxToStatement(decodeText(buf)); out.statements.push({ name: f.name, csv: s.csv, rows: s.rows }); out.notes.push(...s.notes.map((n) => `${f.name}: ${n}`)); return out; }
    if (ext === "sta" || ext === "mt940" || ext === "940") { const s = mt940ToStatement(decodeText(buf)); out.statements.push({ name: f.name, csv: s.csv, rows: s.rows }); out.notes.push(...s.notes.map((n) => `${f.name}: ${n}`)); return out; }
    if (ext === "qif") { const s = qifToStatement(decodeText(buf)); out.statements.push({ name: f.name, csv: s.csv, rows: s.rows }); out.notes.push(...s.notes.map((n) => `${f.name}: ${n}`)); return out; }

    if (ext === "txt") {
      if (!isText) return reject(`"${f.name}" is not a text file.`);
      const t = decodeText(buf);
      if (looksLikeOfx(t)) { const s = ofxToStatement(t); out.statements.push({ name: f.name, csv: s.csv, rows: s.rows }); return out; }
      if (looksLikeMt940(t)) { const s = mt940ToStatement(t); out.statements.push({ name: f.name, csv: s.csv, rows: s.rows }); out.notes.push(...s.notes.map((n) => `${f.name}: ${n}`)); return out; }
      if (looksLikeQif(t)) { const s = qifToStatement(t); out.statements.push({ name: f.name, csv: s.csv, rows: s.rows }); return out; }
      if (looksDelimited(t)) { route(out, f.name, delimitedRows(t), `"${f.name}"`); return out; }
      out.texts.push({ name: f.name, text: plainToText(buf).text }); return out;
    }

    if (ext === "csv" || ext === "tsv") {
      if (!isText) return reject(`"${f.name}" doesn't look like a real ${ext.toUpperCase()} file (its contents are not text).`);
      const text = decodeText(buf);
      const rows = delimitedRows(text);
      if (rows.length >= 2 && looksLikeStatement(rows)) { out.statements.push({ name: f.name, csv: text, rows: rows.length - 1 }); return out; }
      // Read as written, except that UTF-16 and Windows-encoded files are re-encoded as UTF-8 so the reader sees the right characters.
      const original = new TextDecoder("utf-8", { fatal: false }).decode(buf);
      out.files.push(ext === "csv" && original.replace(/^﻿/, "") === text ? f : makeFile(`${f.name.replace(/\.[^.]+$/, "")}.csv`, text));
      if (ext === "tsv" || original.replace(/^﻿/, "") !== text) out.notes.push(`${f.name} was read as ${ext === "tsv" ? "tab-separated text" : "text in another encoding"}.`);
      return out;
    }

    if (ext === "xlsx" || ext === "xlsm" || ext === "xls" || ext === "ods") {
      // A web page or a CSV saved under a spreadsheet name is common: read what it really is.
      if (isText) {
        const t = decodeText(buf);
        if (/<table\b/i.test(t.slice(0, 200_000))) { route(out, f.name, htmlTableRows(t), `"${f.name}"`, [`${f.name} is a web page saved as a spreadsheet; its table was read.`]); return out; }
        if (looksDelimited(t)) { route(out, f.name, delimitedRows(t), `"${f.name}"`, [`${f.name} is a text file saved as a spreadsheet; it was read as one.`]); return out; }
      }
      const wb = await readWorkbook(f.name, buf);
      const base = f.name.replace(/\.[^.]+$/, "");
      const visible = wb.sheets.filter((s) => !s.hidden);
      const usable = visible.map((s) => ({ s, t: trimToTable(s.rows) })).filter((x) => x.t.rows.length >= 2);
      if (wb.sheets.length > visible.length) out.notes.push(`${f.name}: ${wb.sheets.length - visible.length} hidden sheet${wb.sheets.length - visible.length === 1 ? " was" : "s were"} not read.`);
      if (!usable.length) return reject(`"${f.name}" has no sheet with a header row and at least one row of data.`);
      for (const { s, t } of usable) {
        const label = usable.length > 1 ? `${base} - ${s.name}` : base;
        route(out, `${label}.csv`, t.rows, `Sheet "${s.name}"`, [...(t.skipped ? [`${f.name}${usable.length > 1 ? ` (${s.name})` : ""}: the ${t.skipped} line${t.skipped === 1 ? "" : "s"} above the table ${t.skipped === 1 ? "was" : "were"} skipped.`] : []), ...(s.truncated ? [`${f.name} (${s.name}): only the first ${t.rows.length.toLocaleString()} rows were read.`] : [])]);
      }
      out.notes.push(...wb.notes.map((n) => `${f.name}: ${n}`));
      if (usable.length > 1) out.notes.push(`${f.name}: ${usable.length} sheets were read separately.`);
      return out;
    }
    return reject(`"${f.name}" can't be read.`);
  } catch (e) {
    return reject(`${f.name}: ${e instanceof Error ? e.message : "could not be read."}`);
  }
}

/** SHA-256 of the bytes, as hex. Used to drop an identical file that arrives twice in one batch. */
export async function fingerprint(data: ArrayBuffer | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  if (!globalThis.crypto?.subtle) { let h = 5381; for (const b of bytes) h = ((h << 5) + h + b) | 0; return `${bytes.length}:${h}`; }
  const d = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}
