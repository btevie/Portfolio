/**
 * Document intake: .docx, .rtf, .html/.htm and plain text are turned into the plain text the bill reader understands. Table rows become
 * "cell | cell | cell" lines. Text the author hid (Word "hidden" runs, display:none) is left out and reported, never read.
 */
import { billTable, HIDDEN_STYLE, stripHtml } from "../extraction/eml";
import { local, tokens } from "./xml-lite";
import { readZip } from "./zip";

export interface DocText { text: string; notes: string[] }

/** Mostly-ASCII text in UTF-16LE without a BOM: nearly every second byte is zero and the others are not. */
export function looksUtf16le(b: Uint8Array): boolean {
  const n = Math.min(b.length >> 1, 200);
  if (n < 4) return false;
  let odd = 0, even = 0;
  for (let i = 0; i < n; i++) { if (b[2 * i + 1] === 0) odd++; if (b[2 * i] === 0) even++; }
  return odd >= n * 0.8 && even === 0;
}

/** Decodes bytes as text: UTF-8 (with or without BOM), UTF-16 with a BOM, else Windows-1252. Never throws. */
export function decodeText(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b.subarray(2));
  if (looksUtf16le(b)) return new TextDecoder("utf-16le").decode(b); // BOM-less UTF-16 from a Windows tool
  try { return new TextDecoder("utf-8", { fatal: true }).decode(b).replace(/^﻿/, ""); } catch { return new TextDecoder("windows-1252").decode(b); }
}

const clean = (s: string) => s.replace(/\r/g, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/* ------------------------------------------------------------------ docx */
export async function docxToText(data: ArrayBuffer): Promise<DocText> {
  const z = await readZip(data, /\.(xml)$/i);
  const parts = z.files.filter((f) => /^word\/(document|header\d*|footer\d*)\.xml$/i.test(f.path));
  const main = parts.find((f) => /document\.xml$/i.test(f.path));
  if (!main) throw new Error("This Word file has no readable body (it may be password-protected, damaged, or not a real .docx).");
  const notes: string[] = [];
  let hidden = 0;
  const run = (xml: string): string => {
    const lines: string[] = [];
    // Paragraph and table state. A table cell holds paragraphs, which are joined with a space; a row becomes "a | b | c".
    // Tables can nest (a table inside a cell), so rows and cells are stacks: an inner row must not wipe the outer one.
    let para = "", inTable = 0;
    const rows: string[][] = [], cells: string[][] = [];
    const cellNow = () => cells[cells.length - 1];
    let vanish = false, inRun = false, inDel = 0, inT = false;
    const flushPara = () => {
      const t = para.replace(/[ \t]+/g, " ").trim();
      para = "";
      const c = cellNow();
      if (c) { if (t) c.push(t); } else if (t) lines.push(t);
    };
    for (const t of tokens(xml)) {
      const n = local(t.name);
      if (n === "r") { if (t.kind === "open") { inRun = true; vanish = false; } else if (t.kind === "close") inRun = false; }
      else if (n === "vanish" && inRun) vanish = t.attrs["w:val"] !== "0" && t.attrs["w:val"] !== "false";
      else if (n === "del") inDel += t.kind === "open" ? 1 : t.kind === "close" ? -1 : 0;
      else if (n === "tbl") inTable += t.kind === "open" ? 1 : t.kind === "close" ? -1 : 0;
      else if (n === "tr" && t.kind === "open") rows.push([]);
      else if (n === "tr" && t.kind === "close") {
        const r = rows.pop();
        if (r?.some(Boolean)) { const text = r.join(" | "), outer = cellNow(); if (outer) outer.push(text); else lines.push(text); } // a nested row becomes one line of its parent cell
      }
      else if (n === "tc" && t.kind === "open") { flushPara(); cells.push([]); }
      else if (n === "tc" && t.kind === "close") { flushPara(); const done = cells.pop() ?? []; if (!rows.length) rows.push([]); rows[rows.length - 1].push(done.join(" ")); }
      else if (n === "p" && t.kind === "close") flushPara();
      else if (n === "tab" && !vanish && inRun) para += "\t"; // a tab inside a run, not a tab-stop definition in the paragraph settings
      else if ((n === "br" || n === "cr") && !vanish) para += " ";
      else if (n === "t") inT = t.kind === "open"; // only w:t holds visible text: field codes (instrText) and deleted text do not
      else if (t.kind === "text" && inT && !inDel) { if (vanish) { hidden++; } else para += t.text; }
    }
    flushPara();
    void inTable;
    return lines.join("\n");
  };
  const header = parts.filter((f) => /header/i.test(f.path)).map((f) => run(new TextDecoder().decode(f.data)));
  const footer = parts.filter((f) => /footer/i.test(f.path)).map((f) => run(new TextDecoder().decode(f.data)));
  const body = run(new TextDecoder().decode(main.data));
  const out = clean([...header, body, ...footer].filter(Boolean).join("\n"));
  if (hidden) notes.push(`${hidden} piece${hidden === 1 ? "" : "s"} of hidden text in this document ${hidden === 1 ? "was" : "were"} left out. Check the bill against the original.`);
  if (!out) throw new Error("This Word file has no text. If the bill is a picture inside the document, save the page as a PDF or photo instead.");
  return { text: out, notes };
}

/* ------------------------------------------------------------------ rtf */
const SKIP_DEST = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "themedata", "colorschememapping", "latentstyles", "datastore", "listtable", "listoverridetable", "rsidtbl", "generator", "xmlnstbl", "object", "fldinst", "bkmkstart", "bkmkend", "header", "footer", "headerl", "headerr", "footerl", "footerr"]);
export function rtfToText(src: string): DocText {
  if (!/^\s*\{\\rtf/i.test(src)) throw new Error("This is not a real RTF document.");
  const s = src.slice(0, 5_000_000);
  let out = "", depth = 0, skipDepth = 0, uc = 1, skipChars = 0;
  const stack: { uc: number }[] = [];
  const cp1252 = new TextDecoder("windows-1252");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "{") { stack.push({ uc }); depth++; if (depth > 200) throw new Error("This RTF document is nested too deeply to read safely."); continue; }
    if (c === "}") { const top = stack.pop(); if (top) uc = top.uc; if (skipDepth && depth <= skipDepth) skipDepth = 0; depth = Math.max(0, depth - 1); continue; }
    if (c === "\\") {
      const n = s[i + 1];
      if (n === "\\" || n === "{" || n === "}") { if (!skipDepth) out += n; i++; continue; }
      if (n === "'") { const hex = s.slice(i + 2, i + 4); if (skipChars > 0) skipChars--; else if (!skipDepth && /^[0-9a-f]{2}$/i.test(hex)) out += cp1252.decode(Uint8Array.of(parseInt(hex, 16))); i += 3; continue; }
      if (n === "*") { skipDepth = skipDepth || depth; i++; continue; }
      const m = /^([a-z]+)(-?\d+)? ?/i.exec(s.slice(i + 1, i + 40));
      if (!m) { i++; continue; }
      i += m[0].length;
      const w = m[1].toLowerCase(), num = m[2] === undefined ? undefined : parseInt(m[2], 10);
      if (SKIP_DEST.has(w) && !skipDepth) { skipDepth = depth; continue; }
      if (skipDepth) continue;
      if (w === "uc" && num !== undefined) uc = num;
      else if (w === "u" && num !== undefined) { out += String.fromCharCode(num < 0 ? num + 65536 : num); skipChars = uc; }
      else if (w === "par" || w === "line" || w === "sect" || w === "page") out += "\n";
      else if (w === "row") out += "\n";
      else if (w === "tab") out += "\t";
      else if (w === "cell" || w === "nestcell") out += " | ";
      else if (w === "emdash" || w === "endash") out += "-";
      else if (w === "lquote" || w === "rquote") out += "'";
      else if (w === "ldblquote" || w === "rdblquote") out += '"';
      else if (w === "bullet") out += "•";
      continue;
    }
    if (skipChars > 0) { skipChars--; continue; }
    if (skipDepth || c === "\n" || c === "\r") continue;
    out += c;
  }
  const text = clean(out.replace(/ \| \n/g, "\n").replace(/[ \t]*\| *$/gm, "").replace(/\n[ \t]+/g, "\n").replace(/ {2,}/g, " "));
  if (!text) throw new Error("This RTF document has no text.");
  return { text, notes: [] };
}

/* ------------------------------------------------------------------ html / txt */
export function htmlToText(html: string): DocText {
  if (!/<[a-z!][^>]*>/i.test(html.slice(0, 50_000))) throw new Error("This file does not look like a web page.");
  const notes: string[] = [];
  const hidden = html.slice(0, 400_000).match(HIDDEN_STYLE)?.length ?? 0;
  if (hidden) notes.push(`${hidden} piece${hidden === 1 ? "" : "s"} of text were hidden in this page (invisible or zero-size). Anything read from it may not be what you saw: check every amount against the original.`);
  const rows = billTable(html);
  const body = clean(stripHtml(html).replace(/&euro;/g, "€").replace(/&pound;/g, "£").replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Math.min(+n, 0x10ffff))));
  if (rows.length) {
    // A billing table: its cells are read as columns, with the labelled lines ("Invoice number: ...") of the page around it.
    const labelled = body.split("\n").map((l) => l.trim()).filter((l) => /^[A-Za-z #./]{2,40}:\s*\S/.test(l) && !l.includes("|"));
    return { text: [...labelled, ...rows].join("\n"), notes };
  }
  if (!body) throw new Error("This page has no readable text.");
  return { text: body, notes };
}

export function plainToText(buf: ArrayBuffer): DocText {
  const t = clean(decodeText(buf));
  if (!t) throw new Error("This file is empty.");
  return { text: t, notes: [] };
}
