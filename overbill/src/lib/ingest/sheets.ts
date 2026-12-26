/**
 * Spreadsheet intake: .xlsx, .ods and legacy .xls are read on this device into plain rows of text, then handed to the CSV reader.
 * Numbers are written the way the cell displays them (15 significant digits), dates as ISO dates, and nothing is ever calculated or guessed:
 * a cell that cannot be read stays empty and the sheet says so.
 */
import { looksLikeCfb, readCfb } from "./cfb";
import { decodeEntities, local, tokens } from "./xml-lite";
import { readZip } from "./zip";

export interface Sheet { name: string; rows: string[][]; hidden?: boolean; truncated?: boolean }
export interface Workbook { sheets: Sheet[]; notes: string[] }

export const SHEET_LIMITS = { rows: 20_000, cols: 60, cells: 400_000 };

/** A number as a spreadsheet would show it: 15 significant digits, no exponent, no float noise (0.1+0.2 reads as 0.3). */
export function cleanNumber(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const s = Number(n.toPrecision(15)).toString();
  if (!/e/i.test(s)) return s;
  const f = n.toFixed(10).replace(/0+$/, "").replace(/\.$/, "");
  return /e/i.test(f) ? "" : f;
}

/** Excel serial day -> ISO date. Day 60 is the non-existent 1900-02-29; serials below it are shifted by one day. */
export function serialToIso(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_465) return null;
  const whole = Math.floor(serial);
  if (!date1904 && whole === 60) return null;
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, whole < 60 ? 31 : 30);
  const d = new Date(base + whole * 86_400_000);
  return d.toISOString().slice(0, 10);
}

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const BUILTIN_PERCENT = new Set([9, 10]);
/** Whether a number format code shows a date (d, m, y, h tokens outside quotes, brackets and escapes). */
export function formatKind(code: string): "date" | "percent" | "number" {
  const bare = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "").replace(/_./g, "").replace(/\*./g, "").replace(/general|standard/gi, "");
  if (bare.includes("%")) return "percent";
  return /[ydhsm]/i.test(bare) ? "date" : "number";
}

interface Fmt { kind: "date" | "percent" | "number" }
const kindOfId = (id: number, custom: Map<number, string>): Fmt["kind"] => {
  const code = custom.get(id);
  if (code !== undefined) return formatKind(code);
  return BUILTIN_DATE.has(id) ? "date" : BUILTIN_PERCENT.has(id) ? "percent" : "number";
};

function renderNumber(n: number, kind: Fmt["kind"], date1904: boolean): { text: string; note?: string } {
  if (kind === "date") {
    if (n >= 0 && n < 1) { const m = Math.round(n * 1440); return { text: `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}` }; } // a time of day
    const iso = serialToIso(n, date1904);
    if (iso) return { text: iso };
  }
  if (kind === "percent") { const t = cleanNumber(Math.round(n * 1e10) / 1e8); return { text: t ? `${t}%` : "" }; }
  return { text: cleanNumber(n) };
}

const colIndex = (ref: string): number => { let n = 0; for (const ch of ref.replace(/[^A-Za-z]/g, "").toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
const rowIndex = (ref: string): number => parseInt(ref.replace(/\D/g, ""), 10) - 1;

function place(rows: string[][], r: number, c: number, text: string, state: { cells: number; truncated: boolean }) {
  if (r < 0 || c < 0) return;
  if (r >= SHEET_LIMITS.rows || c >= SHEET_LIMITS.cols || state.cells > SHEET_LIMITS.cells) { state.truncated = true; return; }
  if (!text) return;
  while (rows.length <= r) rows.push([]);
  const row = rows[r];
  while (row.length <= c) row.push("");
  row[c] = text; state.cells++;
}

/** Trailing empty cells and rows are dropped; every row is padded to the widest one. */
function tidy(rows: string[][]): string[][] {
  const out = rows.map((r) => { const x = r.map((c) => c.replace(/ /g, " ").trim()); while (x.length && !x[x.length - 1]) x.pop(); return x; });
  while (out.length && !out[out.length - 1].length) out.pop();
  const w = Math.max(0, ...out.map((r) => r.length));
  return out.map((r) => [...r, ...Array(w - r.length).fill("")]);
}

/* ------------------------------------------------------------------ xlsx */
const text = (b: Uint8Array) => new TextDecoder("utf-8").decode(b);

async function readXlsx(data: ArrayBuffer): Promise<Workbook> {
  const z = await readZip(data, /\.(xml|rels)$/i);
  const byPath = new Map(z.files.map((f) => [f.path, f]));
  const find = (p: string) => byPath.get(p) ?? z.files.find((f) => f.path.endsWith(`/${p}`) || f.path === p);
  const wbFile = find("xl/workbook.xml");
  if (!wbFile) throw new Error("This workbook has no sheets that could be read (it may be password-protected or not a real .xlsx).");
  const notes: string[] = [];
  // Number formats and which style uses which.
  const custom = new Map<number, string>();
  const xfKind: Fmt["kind"][] = [];
  const styles = find("xl/styles.xml");
  if (styles) {
    let inXfs = false;
    for (const t of tokens(text(styles.data))) {
      if ((t.kind === "self" || t.kind === "open") && local(t.name) === "numFmt") custom.set(parseInt(t.attrs.numFmtId, 10), t.attrs.formatCode ?? "");
      if (local(t.name) === "cellXfs") inXfs = t.kind === "open";
      if (inXfs && (t.kind === "self" || t.kind === "open") && local(t.name) === "xf") xfKind.push(kindOfId(parseInt(t.attrs.numFmtId ?? "0", 10), custom));
    }
  }
  // Shared strings.
  const shared: string[] = [];
  const sst = find("xl/sharedStrings.xml");
  if (sst) {
    let cur: string | null = null, inT = false, inRPh = false;
    for (const t of tokens(text(sst.data))) {
      const n = local(t.name);
      if (n === "si") { if (t.kind === "open") cur = ""; else if (t.kind === "close") { shared.push(cur ?? ""); cur = null; } else shared.push(""); }
      else if (n === "rPh") inRPh = t.kind === "open"; // phonetic hints are not part of the text
      else if (n === "t") inT = t.kind === "open";
      else if (t.kind === "text" && inT && !inRPh && cur !== null) cur += t.text;
    }
  }
  // Sheet list and the file each one lives in.
  const rels = new Map<string, string>();
  const relFile = find("xl/_rels/workbook.xml.rels");
  if (relFile) for (const t of tokens(text(relFile.data))) if (local(t.name) === "Relationship" && t.attrs.Id) rels.set(t.attrs.Id, t.attrs.Target ?? "");
  const sheetsMeta: { name: string; target: string; hidden: boolean }[] = [];
  let date1904 = false;
  for (const t of tokens(text(wbFile.data))) {
    const n = local(t.name);
    if (n === "workbookPr") date1904 = t.attrs.date1904 === "1" || t.attrs.date1904 === "true";
    if (n === "sheet" && (t.kind === "self" || t.kind === "open")) {
      const target = rels.get(t.attrs["r:id"] ?? "") ?? "";
      sheetsMeta.push({ name: t.attrs.name ?? "Sheet", target: target.replace(/^\/?(xl\/)?/, "xl/"), hidden: !!t.attrs.state && t.attrs.state !== "visible" });
    }
  }
  if (!sheetsMeta.length) throw new Error("This workbook has no sheets.");
  const sheets: Sheet[] = [];
  for (const meta of sheetsMeta.slice(0, 20)) {
    const f = find(meta.target);
    if (!f) { notes.push(`Sheet "${meta.name}" could not be found inside the file.`); continue; }
    const rows: string[][] = [], state = { cells: 0, truncated: false };
    let cell: { r: number; c: number; t: string; s: number; v: string; is: string } | null = null;
    let field: "v" | "is" | "f" | null = null;
    let row = -1, nextCol = 0;
    const merged: string[] = [];
    for (const t of tokens(text(f.data))) {
      const n = local(t.name);
      if (n === "row" && t.kind !== "close") { row = t.attrs.r ? rowIndex(t.attrs.r) : row + 1; nextCol = 0; }
      else if (n === "c" && t.kind !== "close") {
        const c = t.attrs.r ? colIndex(t.attrs.r) : nextCol, r = t.attrs.r ? rowIndex(t.attrs.r) : row;
        nextCol = c + 1;
        cell = { r, c, t: t.attrs.t ?? "n", s: parseInt(t.attrs.s ?? "0", 10) || 0, v: "", is: "" };
        if (t.kind === "self") cell = null;
      } else if (n === "c" && t.kind === "close" && cell) {
        let out = "";
        if (cell.t === "s") { const i = parseInt(cell.v, 10); out = Number.isInteger(i) && shared[i] !== undefined ? shared[i] : ""; }
        else if (cell.t === "inlineStr") out = cell.is;
        else if (cell.t === "str") out = cell.v;
        else if (cell.t === "b") out = cell.v === "1" ? "TRUE" : "FALSE";
        else if (cell.t === "e") out = "";
        else if (cell.t === "d") out = cell.v.slice(0, 10);
        else if (cell.v.trim() !== "") { const num = Number(cell.v); if (Number.isFinite(num)) out = renderNumber(num, xfKind[cell.s] ?? "number", date1904).text; }
        place(rows, cell.r, cell.c, out, state);
        cell = null; field = null;
      } else if (cell && n === "v") field = t.kind === "open" ? "v" : null;
      else if (cell && n === "t" && t.kind === "open") field = "is";
      else if (cell && n === "f") field = t.kind === "open" ? "f" : null;
      else if (t.kind === "text" && cell && field && field !== "f") { if (field === "v") cell.v += t.text; else cell.is += t.text; }
      else if (n === "mergeCell" && t.attrs.ref) merged.push(t.attrs.ref);
    }
    if (merged.length) notes.push(`Sheet "${meta.name}" has merged cells; only the top-left cell of each merge holds a value.`);
    sheets.push({ name: meta.name, rows: tidy(rows), hidden: meta.hidden, truncated: state.truncated });
  }
  return { sheets, notes };
}

/* ------------------------------------------------------------------ ods */
async function readOds(data: ArrayBuffer): Promise<Workbook> {
  const z = await readZip(data, /^content\.xml$/i);
  const f = z.files.find((x) => x.path === "content.xml");
  if (!f) throw new Error("This spreadsheet has no content that could be read (it may be encrypted or not a real .ods).");
  const sheets: Sheet[] = [];
  let cur: { name: string; rows: string[][]; state: { cells: number; truncated: boolean }; r: number } | null = null;
  let cell: { rep: number; type: string; value: string; date: string; paras: string[]; cur: string | null; percent: boolean } | null = null;
  let rowCells: { rep: number; text: string }[] = [], rowRep = 1, depth = 0;
  const finishRow = () => {
    if (!cur) return;
    const nonEmpty = rowCells.some((c) => c.text);
    if (nonEmpty) {
      const reps = Math.min(rowRep, 50);
      for (let k = 0; k < reps; k++) { let c = 0; for (const x of rowCells) { for (let j = 0; j < Math.min(x.rep, SHEET_LIMITS.cols); j++) place(cur.rows, cur.r + k, c + j, x.text, cur.state); c += x.rep; } }
    }
    cur.r += rowRep > 1000 && !nonEmpty ? 1 : rowRep;
  };
  for (const t of tokens(text(f.data))) {
    const n = local(t.name);
    if (n === "table" && t.kind === "open" && depth === 0) { cur = { name: t.attrs["table:name"] ?? `Sheet ${sheets.length + 1}`, rows: [], state: { cells: 0, truncated: false }, r: 0 }; depth = 1; }
    else if (n === "table" && t.kind === "close" && cur) { sheets.push({ name: cur.name, rows: tidy(cur.rows), truncated: cur.state.truncated }); cur = null; depth = 0; }
    else if (!cur) continue;
    else if (n === "table-row" && t.kind !== "close") { rowCells = []; rowRep = Math.max(1, parseInt(t.attrs["table:number-rows-repeated"] ?? "1", 10) || 1); if (t.kind === "self") finishRow(); }
    else if (n === "table-row" && t.kind === "close") finishRow();
    else if ((n === "table-cell" || n === "covered-table-cell") && t.kind !== "close") {
      const rep = Math.max(1, parseInt(t.attrs["table:number-columns-repeated"] ?? "1", 10) || 1);
      cell = { rep, type: t.attrs["office:value-type"] ?? "", value: t.attrs["office:value"] ?? "", date: t.attrs["office:date-value"] ?? "", paras: [], cur: null, percent: t.attrs["office:value-type"] === "percentage" };
      if (t.kind === "self" || n === "covered-table-cell") { rowCells.push({ rep, text: cellText(cell) }); cell = null; }
    } else if (n === "table-cell" && t.kind === "close" && cell) { rowCells.push({ rep: cell.rep, text: cellText(cell) }); cell = null; }
    else if (cell && n === "p") { if (t.kind === "open") cell.cur = ""; else if (t.kind === "close") { cell.paras.push(cell.cur ?? ""); cell.cur = null; } }
    else if (cell && t.kind === "text" && cell.cur !== null) cell.cur += t.text;
    else if (cell && n === "s" && cell.cur !== null) cell.cur += " ".repeat(Math.min(parseInt(t.attrs["text:c"] ?? "1", 10) || 1, 20));
    else if (cell && n === "line-break" && cell.cur !== null) cell.cur += " ";
  }
  return { sheets, notes: [] };
}
function cellText(c: { type: string; value: string; date: string; paras: string[]; percent: boolean }): string {
  if (c.type === "float" || c.type === "currency" || c.type === "percentage") { const n = Number(c.value); return c.value !== "" && Number.isFinite(n) ? (c.type === "percentage" ? `${cleanNumber(Math.round(n * 1e10) / 1e8)}%` : cleanNumber(n)) : c.paras.join(" ").trim(); }
  if (c.type === "date") return c.date.slice(0, 10);
  if (c.type === "boolean") return c.paras.join(" ").trim();
  return c.paras.join(" ").replace(/\s+/g, " ").trim();
}

/* ------------------------------------------------------------------ xls (BIFF8) */
const RK = (rk: number): number => { const n = rk & 2 ? (rk >> 2) : (() => { const b = new DataView(new ArrayBuffer(8)); b.setUint32(4, (rk & 0xfffffffc) >>> 0, true); return b.getFloat64(0, true); })(); return rk & 1 ? n / 100 : n; };

function readXls(data: Uint8Array): Workbook {
  const cfb = readCfb(data);
  const e = cfb.entries.find((x) => x.type === 2 && /^(workbook|book)$/i.test(x.name));
  if (!e) throw new Error("This file is not an Excel 97-2003 workbook.");
  const b = cfb.read(e);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // Records, with CONTINUE records kept as separate chunks (string tables span them).
  interface Rec { type: number; at: number; len: number; cont: [number, number][] }
  const recs: Rec[] = [];
  for (let o = 0; o + 4 <= b.length && recs.length < 2_000_000;) {
    const type = v.getUint16(o, true), len = v.getUint16(o + 2, true);
    if (o + 4 + len > b.length) break;
    if (type === 0x3c && recs.length) recs[recs.length - 1].cont.push([o + 4, len]); else recs.push({ type, at: o + 4, len, cont: [] });
    o += 4 + len;
  }
  const notes: string[] = [];
  const bof = recs[0];
  if (!bof || bof.type !== 0x0809) throw new Error("This file is not an Excel 97-2003 workbook.");
  if (v.getUint16(bof.at, true) < 0x600) throw new Error("This is an Excel 5.0/95 workbook, which can't be read here. Open it in Excel and save it as .xlsx or CSV.");
  if (recs.some((r) => r.type === 0x002f)) throw new Error("This workbook is password-protected. Remove the password in Excel and save a copy as .xlsx or CSV.");
  const custom = new Map<number, string>(), xf: number[] = [], bounds: { name: string; at: number; type: number; hidden: boolean }[] = [];
  let date1904 = false;
  const sst: string[] = [];
  const u16 = (o: number) => v.getUint16(o, true);
  for (const r of recs) {
    if (r.type === 0x0022) date1904 = u16(r.at) === 1;
    else if (r.type === 0x041e) { const cch = u16(r.at + 2), wide = b[r.at + 4] & 1; custom.set(u16(r.at), wide ? new TextDecoder("utf-16le").decode(b.subarray(r.at + 5, r.at + 5 + cch * 2)) : Array.from(b.subarray(r.at + 5, r.at + 5 + cch), (c) => String.fromCharCode(c)).join("")); }
    else if (r.type === 0x00e0) xf.push(u16(r.at + 2));
    else if (r.type === 0x0085) { const cch = b[r.at + 6], wide = b[r.at + 7] & 1; bounds.push({ at: v.getUint32(r.at, true), hidden: b[r.at + 4] !== 0, type: b[r.at + 5], name: wide ? new TextDecoder("utf-16le").decode(b.subarray(r.at + 8, r.at + 8 + cch * 2)) : Array.from(b.subarray(r.at + 8, r.at + 8 + cch), (c) => String.fromCharCode(c)).join("") }); }
    else if (r.type === 0x00fc) readSst(r);
  }
  function readSst(r: Rec) {
    const chunks: [number, number][] = [[r.at + 8, r.len - 8], ...r.cont];
    let ci = 0, pos = chunks[0][0];
    const end = () => chunks[ci][0] + chunks[ci][1];
    const byte = () => { if (pos >= end()) { ci++; if (ci >= chunks.length) throw new RangeError("end"); pos = chunks[ci][0]; } return b[pos++]; };
    const word = () => byte() | (byte() << 8);
    const dword = () => (word() | (word() << 16)) >>> 0;
    const total = v.getUint32(r.at + 4, true);
    try {
      for (let n = 0; n < total && n < 400_000; n++) {
        const cch = word(), flags = byte();
        let wide = flags & 1;
        const runs = flags & 8 ? word() : 0, ext = flags & 4 ? dword() : 0;
        let s = "";
        for (let k = 0; k < cch; k++) {
          if (pos >= end()) { ci++; if (ci >= chunks.length) throw new RangeError("end"); pos = chunks[ci][0]; wide = b[pos++] & 1; } // a string that continues starts with a fresh flag byte
          s += wide ? String.fromCharCode(b[pos] | (b[pos + 1] << 8)) : String.fromCharCode(b[pos]);
          pos += wide ? 2 : 1;
        }
        for (let k = 0; k < runs * 4 + ext; k++) byte();
        sst.push(s);
      }
    } catch (err) { if (!(err instanceof RangeError)) throw err; }
  }
  const kindOfXf = (i: number): Fmt["kind"] => kindOfId(xf[i] ?? 0, custom);
  const sheets: Sheet[] = [];
  for (const sb of bounds.slice(0, 20)) {
    if (sb.type !== 0) continue; // charts and macro sheets
    const start = recs.findIndex((r) => r.at - 4 === sb.at);
    if (start < 0) continue;
    const rows: string[][] = [], state = { cells: 0, truncated: false };
    let lastFormula: { r: number; c: number } | null = null;
    for (let i = start + 1; i < recs.length && recs[i].type !== 0x000a; i++) {
      const r = recs[i], at = r.at;
      const put = (row: number, col: number, t: string) => place(rows, row, col, t, state);
      switch (r.type) {
        case 0x00fd: put(u16(at), u16(at + 2), sst[v.getUint32(at + 6, true)] ?? ""); break;
        case 0x0203: put(u16(at), u16(at + 2), renderNumber(v.getFloat64(at + 6, true), kindOfXf(u16(at + 4)), date1904).text); break;
        case 0x027e: put(u16(at), u16(at + 2), renderNumber(RK(v.getUint32(at + 6, true)), kindOfXf(u16(at + 4)), date1904).text); break;
        case 0x00bd: { const row = u16(at), first = u16(at + 2), last = u16(at + r.len - 2); for (let c = first, o = at + 4; c <= last && o + 6 <= at + r.len - 2; c++, o += 6) put(row, c, renderNumber(RK(v.getUint32(o + 2, true)), kindOfXf(u16(o)), date1904).text); break; }
        case 0x0204: { const cch = u16(at + 6), wide = b[at + 8] & 1; put(u16(at), u16(at + 2), wide ? new TextDecoder("utf-16le").decode(b.subarray(at + 9, at + 9 + cch * 2)) : Array.from(b.subarray(at + 9, at + 9 + cch), (c) => String.fromCharCode(c)).join("")); break; }
        case 0x0006: { // formula: keep the stored result, never recalculate
          const row = u16(at), col = u16(at + 2);
          if (b[at + 12] === 0xff && b[at + 13] === 0xff) lastFormula = b[at + 6] === 0 ? { r: row, c: col } : null; // text result follows in a STRING record
          else put(row, col, renderNumber(v.getFloat64(at + 6, true), kindOfXf(u16(at + 4)), date1904).text);
          break;
        }
        case 0x0207: if (lastFormula) { const cch = u16(at), wide = b[at + 2] & 1; put(lastFormula.r, lastFormula.c, wide ? new TextDecoder("utf-16le").decode(b.subarray(at + 3, at + 3 + cch * 2)) : Array.from(b.subarray(at + 3, at + 3 + cch), (c) => String.fromCharCode(c)).join("")); lastFormula = null; } break;
      }
    }
    sheets.push({ name: sb.name, rows: tidy(rows), hidden: sb.hidden, truncated: state.truncated });
  }
  if (!sheets.length) throw new Error("This workbook has no sheets that could be read.");
  return { sheets, notes };
}

/** True when the bytes are a zip container (xlsx, ods, docx all are). */
export const isZipBytes = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b;

export async function readWorkbook(name: string, data: ArrayBuffer): Promise<Workbook> {
  const ext = name.split(".").pop()?.toLowerCase();
  const bytes = new Uint8Array(data);
  let wb: Workbook;
  if (ext === "xls" && looksLikeCfb(bytes)) wb = readXls(bytes);
  else if (ext === "xls" && isZipBytes(bytes)) wb = await readXlsx(data); // a .xlsx saved under the old extension
  else if (ext === "ods") { if (!isZipBytes(bytes)) throw new Error("This is not a real .ods file."); wb = await readOds(data); }
  else if (ext === "xlsx" || ext === "xlsm") {
    if (looksLikeCfb(bytes)) throw new Error("This workbook is password-protected (or saved in an old format). Remove the password in Excel and save a copy as .xlsx or CSV.");
    if (!isZipBytes(bytes)) throw new Error("This is not a real .xlsx file.");
    wb = await readXlsx(data);
  } else throw new Error("This spreadsheet type is not supported.");
  return wb;
}

/** Plain CSV text for rows. No formula neutralising here: this is input to the reader, not an export. */
export function rowsToCsv(rows: string[][]): string {
  const q = (c: string) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return rows.map((r) => r.map(q).join(",")).join("\n");
}

/**
 * Drops title rows and notes above the table: the header is the first row (within the first 30) that has several filled cells,
 * followed by a row that does too. Columns that are entirely empty are removed.
 */
export function trimToTable(rows: string[][]): { rows: string[][]; skipped: number } {
  if (rows.length < 2) return { rows, skipped: 0 };
  const filled = (r: string[]) => r.filter((c) => c.trim()).length;
  const width = Math.max(...rows.slice(0, 60).map(filled));
  const need = Math.max(2, Math.ceil(width * 0.6));
  let at = rows.findIndex((r, i) => i < 30 && filled(r) >= need && rows[i + 1] && filled(rows[i + 1]) >= Math.min(need, 2));
  if (at < 0) at = 0;
  const body = rows.slice(at);
  const keep = body[0].map((_, c) => body.some((r) => (r[c] ?? "").trim()));
  return { rows: body.map((r) => r.filter((_, c) => keep[c])), skipped: at };
}

export { decodeEntities };
