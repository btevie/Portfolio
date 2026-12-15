/**
 * Minimal reader for a saved email (.eml): finds the readable body and any PDF attachment, so "save the email and drop it
 * here" works without any mailbox access or server. Only what invoice extraction needs is decoded.
 */
import { checkEml, HOLD_ADVICE } from "../../security/eml-guard";
import { extractAnchors, extractUrls, guardLinks, linkNotes, senderDomain } from "../../security/link-guard";

export interface Attachment { name: string; data: ArrayBuffer }
export interface EmlContent {
  subject: string; from: string; text: string; pdfs: Attachment[];
  date?: string;
  /** Spreadsheet, document, bank-file, e-invoice and picture attachments (everything but PDFs, which are in `pdfs`). */
  files?: Attachment[];
  /** Rows of a billing table found in the HTML, as "description | quantity | unit price | total", followed by any totals as "Label: value". */
  billLines?: string[];
  /** Anchors found in HTML parts (address and visible label). Never fetched or rendered. */
  anchors?: { href: string; text: string }[];
  /** Plain-language warnings about the message itself: suspicious links, hidden text, invisible characters. Shown beside what was read. */
  warnings?: string[];
  /** Reply-To and Return-Path as sent, and whether the header checks call for an out-of-band verification hold. */
  replyTo?: string; returnPath?: string; hold?: boolean;
  /** Text of text-like attachments (txt, html, xml). Kept apart from the body, but still checked for payment-change wording. */
  attachedText?: string;
  /** Pieces of the HTML the sender hid from the reader (display:none, zero font size, transparent). */
  hiddenHtml?: number;
}
/** Largest saved email read at all. A bigger file is refused before any of it is decoded. */
export const MAX_EML_BYTES = 40 * 1024 * 1024;
/** Inline styles that hide text from a reader but not from a text extractor. */
export const HIDDEN_STYLE = /style\s*=\s*["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d])|opacity\s*:\s*0(?![.\d])|max-height\s*:\s*0|color\s*:\s*(?:#fff(?:fff)?|white)\s*[;"'])/gi;
const INVISIBLE_RUN = /[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

const latin1 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };
const toBytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);

function splitHeaders(part: string): { headers: Record<string, string>; body: string } {
  const m = /\r?\n\r?\n/.exec(part);
  const head = m ? part.slice(0, m.index) : part;
  const body = m ? part.slice(m.index + m[0].length) : "";
  const headers: Record<string, string> = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return { headers, body };
}

const param = (value: string | undefined, name: string) => new RegExp(`${name}\\s*=\\s*("([^"]*)"|[^;\\s]+)`, "i").exec(value ?? "")?.slice(2, 3)[0] ?? new RegExp(`${name}\\s*=\\s*([^;\\s"]+)`, "i").exec(value ?? "")?.[1];

function decodeBody(body: string, encoding: string | undefined): Uint8Array {
  const enc = (encoding ?? "").toLowerCase();
  if (enc === "base64") { try { return toBytes(atob(body.replace(/\s+/g, ""))); } catch { return new Uint8Array(); } }
  if (enc === "quoted-printable") {
    const s = body.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
    return toBytes(s);
  }
  return toBytes(body);
}

/** Removes `<tag ...>` runs, and everything between <script>/<style> and its closing tag, in one linear pass (no backtracking, no DOM, nothing is ever fetched). */
const BLOCK = /^<(script|style)\b/i;
export function stripHtml(h: string): string {
  const src = h.length > 400_000 ? h.slice(0, 400_000) : h;
  const low = src.length === src.toLowerCase().length ? src.toLowerCase() : src; // one lowercase copy, not one per tag
  let out = "", nextGt = -2; // the next ">" is remembered, so thousands of "<" with no ">" cannot each rescan the rest
  for (let i = 0; i < src.length;) {
    const lt = src.indexOf("<", i);
    if (lt < 0) { out += src.slice(i); break; }
    out += src.slice(i, lt);
    const m = BLOCK.exec(src.slice(lt, lt + 10));
    if (m) { const close = low.indexOf(`</${m[1].toLowerCase()}`, lt); if (close < 0) break; const end = src.indexOf(">", close); i = end < 0 ? src.length : end + 1; continue; }
    if (nextGt !== -1 && nextGt < lt) nextGt = src.indexOf(">", lt);
    const gt = nextGt;
    if (gt < 0 || gt - lt > 2000) { out += " "; i = lt + 1; continue; } // a stray "<": drop it and carry on
    const tag = src.slice(lt + 1, gt);
    out += /^\/?(br|p|div|tr|li|h\d)\b/i.test(tag) && (/^\/?br\b/i.test(tag) || tag.startsWith("/")) ? "\n" : " ";
    i = gt + 1;
  }
  return out.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/[ \t]+/g, " ");
}

const cellText = (h: string) => stripHtml(h).replace(/[|\n]+/g, " ").replace(/&euro;/g, "€").replace(/&pound;/g, "£").trim();
const HEAD = { d: /^(description|item|service|product|omschrijving|dienst)\b/i, q: /^(qty|quantity|aantal|units|seats)\b/i, p: /^(unit price|price|rate|prijs|tarief|stukprijs)\b/i, t: /^(amount|total|line total|bedrag|totaal)\b/i };
/** A totals row is only the total's own name, perhaps with a rate, currency or "incl. VAT": "Tax advisory" or "Total care plan" are things that were bought. */
const TOTAL_HEAD = /^(subtotal|subtotaal|total amount due|total payable|tax|vat|btw|total|totaal|amount due|te betalen)\b/i;
// One token at a time, each anchored and without nested repetition, so a hostile label cannot make matching backtrack.
const TOTAL_TAIL = /^ ?(?:amount\b|bedrag\b|due\b|payable\b|\(|\)|(?:incl|excl)\.? ?(?:vat|btw|tax)\b|(?:(?:vat|btw|tax) ?)?(?:@ ?)?\d{1,2}(?:[.,]\d{1,3})? ?%|(?:EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN|CAD|AUD|JPY)\b|[€$£]|:)/i;
function totalLabel(label: string): string | null {
  const head = label.length <= 80 ? TOTAL_HEAD.exec(label) : null;
  if (!head) return null;
  let rest = label.slice(head[0].length);
  for (let m = TOTAL_TAIL.exec(rest); m; m = TOTAL_TAIL.exec(rest)) rest = rest.slice(m[0].length);
  return rest.trim() ? null : head[1].toLowerCase();
}
const LABEL: Record<string, string> = { "total amount due": "Total", "total payable": "Total", subtotaal: "Subtotal", btw: "Tax", vat: "Tax", totaal: "Total", "te betalen": "Total", "amount due": "Total" };

/** Reads the first HTML table whose header names a description and an amount. Linear scanning on a bounded string; nothing is rendered. */
export function billTable(html: string): string[] {
  const src = html.slice(0, 400_000);
  for (const table of src.split(/<table\b/i).slice(1, 60)) {
    const rows = table.split(/<tr\b/i).slice(1, 600).map((r) => r.split(/<t[dh]\b/i).slice(1, 13).map((c) => cellText(`<td${c.split(/<\/t[dh]>/i)[0]}`)));
    const at = rows.findIndex((r) => r.some((c) => HEAD.d.test(c)) && r.some((c) => HEAD.t.test(c) || HEAD.p.test(c)));
    if (at < 0) continue;
    const col = (re: RegExp) => rows[at].findIndex((c) => re.test(c));
    const d = col(HEAD.d), q = col(HEAD.q), p = col(HEAD.p), t = col(HEAD.t);
    const lines: string[] = [], totals: string[] = [];
    for (const r of rows.slice(at + 1)) {
      const label = r.find((c) => c)?.replace(/\s+/g, " ").trim().replace(/ ?:$/, "") ?? "", last = [...r].reverse().find((c) => /\d/.test(c));
      const k = totalLabel(label);
      if (k && last && last !== label) { totals.push(`${LABEL[k] ?? k[0].toUpperCase() + k.slice(1)}: ${last}`); continue; }
      const desc = r[d], price = p >= 0 ? r[p] : r[t], total = t >= 0 ? r[t] : "";
      const qty = q >= 0 && r[q] ? r[q] : "1"; // a charge with an empty quantity cell (shipping, say) is one of it
      if (!desc || !/\d/.test(price ?? "") || !/\d/.test(qty ?? "")) continue;
      lines.push([desc, qty, p >= 0 ? price : q >= 0 ? "" : total, total].join(" | "));
    }
    if (lines.length && lines.every((l) => /\d/.test(l.split(" | ")[2]))) return [...lines, ...totals];
  }
  return [];
}

const MAX_PARTS = 60, MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024, MAX_ATTACHMENTS = 10, MAX_TEXT = 200_000;

function walk(raw: string, out: EmlContent, depth = 0): void {
  if (depth > 6) return;
  const { headers, body } = splitHeaders(raw);
  const type = (headers["content-type"] ?? "text/plain").toLowerCase();
  const boundary = param(headers["content-type"], "boundary");
  if (type.startsWith("multipart/") && boundary) {
    const parts: string[] = [];
    for (const part of body.split(`--${boundary}`).slice(1, MAX_PARTS + 1)) { if (part.startsWith("--")) break; parts.push(part.replace(/^\r?\n/, "")); }
    if (type.startsWith("multipart/alternative")) {
      // Alternatives are the same message in several formats: read one (plain text preferred), never both, or every line doubles.
      const subs = parts.map((p) => { const sub: EmlContent = { subject: "", from: "", text: "", pdfs: [] }; walk(p, sub, depth + 1); return { sub, html: /html/i.test(splitHeaders(p).headers["content-type"] ?? "") }; });
      const pick = subs.find((s) => !s.html && s.sub.text.trim()) ?? subs.find((s) => s.sub.text.trim());
      if (pick) out.text += (out.text ? "\n" : "") + pick.sub.text;
      for (const s of subs) { if (s.sub.anchors) (out.anchors ??= []).push(...s.sub.anchors); if (s.sub.hiddenHtml) out.hiddenHtml = (out.hiddenHtml ?? 0) + s.sub.hiddenHtml; out.pdfs.push(...s.sub.pdfs); if (s.sub.files) (out.files ??= []).push(...s.sub.files); if (s.sub.billLines) out.billLines ??= s.sub.billLines; }
      return;
    }
    for (const p of parts) walk(p, out, depth + 1);
    return;
  }
  const bytes = decodeBody(body, headers["content-transfer-encoding"]);
  const name = param(headers["content-disposition"], "filename") ?? param(headers["content-type"], "name") ?? "";
  if (type.includes("application/pdf") || /\.pdf$/i.test(name)) {
    if (bytes.length && bytes.length <= MAX_ATTACHMENT_BYTES && out.pdfs.length < MAX_ATTACHMENTS) out.pdfs.push({ name: name || "attachment.pdf", data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer });
    return;
  }
  if (/\.(csv|tsv|xlsx?|xlsm|ods|docx|rtf|ofx|qbo|qif|png|jpe?g|webp|heic|heif|tiff?|bmp)$/i.test(name) || (/\.(txt|html?|xml)$/i.test(name) && /attachment/i.test(headers["content-disposition"] ?? ""))) { // text-like parts are bodies unless sent as attachments
    if (bytes.length && bytes.length <= MAX_ATTACHMENT_BYTES && (out.files?.length ?? 0) < MAX_ATTACHMENTS) (out.files ??= []).push({ name, data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer });
    if (/\.(txt|html?|xml)$/i.test(name) && bytes.length <= MAX_ATTACHMENT_BYTES) { // the payment-change check must still see what an attached note says
      const cs = (param(headers["content-type"], "charset") ?? "utf-8").toLowerCase(); // the charset the sender declared, so UTF-16 wording is read as words
      let t: string; try { t = new TextDecoder(cs).decode(bytes); } catch { t = latin1(bytes); }
      t = t.replace(/\u0000/g, "");
      out.attachedText = ((out.attachedText ?? "") + "\n" + (/\.html?$/i.test(name) ? stripHtml(t) : t)).slice(0, MAX_TEXT);
    }
    return;
  }
  if (type.startsWith("text/")) {
    const charset = (param(headers["content-type"], "charset") ?? "utf-8").toLowerCase();
    let decoded: string;
    try { decoded = new TextDecoder(charset).decode(bytes); } catch { decoded = latin1(bytes); }
    const text = type.includes("html") ? stripHtml(decoded) : decoded;
    if (type.includes("html")) {
      (out.anchors ??= []).push(...extractAnchors(decoded).slice(0, 200 - (out.anchors?.length ?? 0)));
      out.hiddenHtml = (out.hiddenHtml ?? 0) + (decoded.slice(0, 400_000).match(HIDDEN_STYLE)?.length ?? 0);
    }
    if (type.includes("html") && !out.billLines) { const rows = billTable(decoded); if (rows.length) out.billLines = rows; }
    if (out.text.length < MAX_TEXT) out.text += (out.text ? "\n" : "") + text.slice(0, MAX_TEXT);
  }
}

export function parseEml(buffer: ArrayBuffer): EmlContent {
  if (buffer.byteLength > MAX_EML_BYTES) throw new Error("This email file is too large to read safely.");
  const raw = latin1(new Uint8Array(buffer));
  const { headers } = splitHeaders(raw);
  const out: EmlContent = { subject: headers["subject"] ?? "", from: headers["from"] ?? "", text: "", pdfs: [], ...(headers["date"] ? { date: headers["date"] } : {}), ...(headers["reply-to"] ? { replyTo: headers["reply-to"] } : {}), ...(headers["return-path"] ? { returnPath: headers["return-path"] } : {}) };
  walk(raw, out);
  const invisible = out.text.match(INVISIBLE_RUN)?.length ?? 0;
  out.text = out.text.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  out.warnings = emailWarnings(out, invisible);
  const guard = checkEml(out.attachedText ? { ...out, text: `${out.text}\n${out.attachedText}` } : out);
  if (guard.risks.length) out.warnings = [...guard.risks.filter((r) => r.kind !== "hidden_characters" || !out.warnings?.length).map((r) => r.text), ...(guard.hold ? [HOLD_ADVICE] : []), ...(out.warnings ?? [])];
  if (guard.hold) out.hold = true;
  return out;
}

/** What is wrong with the message itself, in plain words. Link findings name the host only. */
function emailWarnings(m: EmlContent, invisible: number): string[] {
  const known = [senderDomain(m.from)].filter((d): d is string => !!d);
  const anchors = [...(m.anchors ?? []), ...extractUrls(m.text).map((href) => ({ href, text: "" }))];
  const w = linkNotes(guardLinks(anchors, { knownDomains: known }));
  if (m.hiddenHtml) w.push(`This email contains ${m.hiddenHtml} piece${m.hiddenHtml === 1 ? "" : "s"} of text hidden from the reader (invisible or zero-size). Anything read from it may not be what you saw: check every amount and the bank details against the original.`);
  if (invisible >= 3) w.push(`This email contains ${invisible} invisible characters. They were removed, but they are sometimes used to disguise an account number or a name.`);
  return w;
}
