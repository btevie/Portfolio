/**
 * Minimal reader for a saved email (.eml): finds the readable body and any PDF attachment, so "save the email and drop it
 * here" works without any mailbox access or server. Only what invoice extraction needs is decoded.
 */
import { extractLinks, mergeLinks, type MailLink } from "./links";
export interface Attachment { name: string; data: ArrayBuffer }
export interface EmlContent {
  subject: string; from: string; text: string; pdfs: Attachment[];
  date?: string;
  /** CSV and picture attachments. */
  files?: Attachment[];
  /** Rows of a billing table found in the HTML, as "description | quantity | unit price | total", followed by any totals as "Label: value". */
  billLines?: string[];
  links?: MailLink[];
}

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
function stripHtml(h: string): string {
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
      for (const s of subs) { if (s.sub.links) out.links = mergeLinks([...(out.links ?? []), ...s.sub.links]); out.pdfs.push(...s.sub.pdfs); if (s.sub.files) (out.files ??= []).push(...s.sub.files); if (s.sub.billLines) out.billLines ??= s.sub.billLines; }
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
  if (/\.(csv|png|jpe?g|webp)$/i.test(name)) {
    if (bytes.length && bytes.length <= MAX_ATTACHMENT_BYTES && (out.files?.length ?? 0) < MAX_ATTACHMENTS) (out.files ??= []).push({ name, data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer });
    return;
  }
  if (type.startsWith("text/")) {
    const charset = (param(headers["content-type"], "charset") ?? "utf-8").toLowerCase();
    let decoded: string;
    try { decoded = new TextDecoder(charset).decode(bytes); } catch { decoded = latin1(bytes); }
    const text = type.includes("html") ? stripHtml(decoded) : decoded;
    if (type.includes("html") && !out.billLines) { const rows = billTable(decoded); if (rows.length) out.billLines = rows; }
    const links = extractLinks(decoded, type.includes("html"));
    if (links.length) out.links = mergeLinks([...(out.links ?? []), ...links]);
    if (out.text.length < MAX_TEXT) out.text += (out.text ? "\n" : "") + text.slice(0, MAX_TEXT);
  }
}

export function parseEml(buffer: ArrayBuffer): EmlContent {
  const raw = latin1(new Uint8Array(buffer));
  const { headers } = splitHeaders(raw);
  const out: EmlContent = { subject: headers["subject"] ?? "", from: headers["from"] ?? "", text: "", pdfs: [], ...(headers["date"] ? { date: headers["date"] } : {}) };
  walk(raw, out);
  out.text = out.text.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  return out;
}
