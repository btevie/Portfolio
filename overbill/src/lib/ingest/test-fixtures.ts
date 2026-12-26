/** Test-only builders for the file formats the intake reads: ZIP, xlsx, ods, docx, OLE2 (xls, msg). Never imported by the app. */
import { deflateRawSync } from "node:zlib";
import { crc32 } from "./zip";

export function zip(files: [string, string | Uint8Array, boolean?][]): ArrayBuffer {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, content, deflate] of files) {
    const raw = Buffer.from(content as string), data = deflate ? deflateRawSync(raw) : raw, n = Buffer.from(name), crc = crc32(raw);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(deflate ? 8 : 0, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(deflate ? 8 : 0, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    parts.push(local, n, data); central.push(c, n); offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  const all = Buffer.concat([...parts, dir, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length) as ArrayBuffer;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export type Cell = string | number | { date: number } | { pct: number } | null;

/** An .xlsx with shared strings, a date style (builtin 14) and a percent style (builtin 9). */
export function xlsx(sheets: { name: string; rows: Cell[][]; hidden?: boolean }[], opts: { date1904?: boolean } = {}): ArrayBuffer {
  const shared: string[] = [];
  const idx = (s: string) => { let i = shared.indexOf(s); if (i < 0) { i = shared.length; shared.push(s); } return i; };
  const col = (c: number) => String.fromCharCode(65 + c);
  const sheetXml = (rows: Cell[][]) => `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.map((r, ri) => `<row r="${ri + 1}">${r.map((c, ci) => {
    const ref = `${col(ci)}${ri + 1}`;
    if (c === null) return "";
    if (typeof c === "string") return `<c r="${ref}" t="s"><v>${idx(c)}</v></c>`;
    if (typeof c === "number") return `<c r="${ref}"><v>${c}</v></c>`;
    if ("date" in c) return `<c r="${ref}" s="1"><v>${c.date}</v></c>`;
    return `<c r="${ref}" s="2"><v>${c.pct}</v></c>`;
  }).join("")}</row>`).join("")}</sheetData></worksheet>`;
  const sheetFiles = sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows)] as [string, string]);
  return zip([
    ["[Content_Types].xml", "<Types/>"],
    ["xl/workbook.xml", `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr${opts.date1904 ? ' date1904="1"' : ""}/><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<Relationships>${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`],
    ["xl/styles.xml", `<styleSheet><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="9"/></cellXfs></styleSheet>`],
    ...sheetFiles,
    ["xl/sharedStrings.xml", `<sst>${shared.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join("")}</sst>`],
  ]);
}

/** An .ods with one sheet. Number cells carry office:value; `repeatEmptyRows` adds a huge repeated blank row, as real files do. */
export function ods(rows: (string | number)[][], repeatEmptyRows = 0): ArrayBuffer {
  const cell = (c: string | number) => typeof c === "number" ? `<table:table-cell office:value-type="float" office:value="${c}"><text:p>${c}</text:p></table:table-cell>` : /^\d{4}-\d{2}-\d{2}$/.test(c) ? `<table:table-cell office:value-type="date" office:date-value="${c}"><text:p>${c}</text:p></table:table-cell>` : `<table:table-cell office:value-type="string"><text:p>${esc(c)}</text:p></table:table-cell>`;
  return zip([["content.xml", `<?xml version="1.0"?><office:document-content xmlns:office="o" xmlns:table="t" xmlns:text="x"><office:body><office:spreadsheet><table:table table:name="Invoices">${rows.map((r) => `<table:table-row>${r.map(cell).join("")}</table:table-row>`).join("")}${repeatEmptyRows ? `<table:table-row table:number-rows-repeated="${repeatEmptyRows}"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>` : ""}</table:table></office:spreadsheet></office:body></office:document-content>`]]);
}

export function docx(bodyXml: string, extra: [string, string][] = []): ArrayBuffer {
  return zip([["[Content_Types].xml", "<Types/>"], ["word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${bodyXml}</w:body></w:document>`], ...extra]);
}
export const wp = (text: string, hidden = false) => `<w:p><w:r>${hidden ? "<w:rPr><w:vanish/></w:rPr>" : ""}<w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
export const wtable = (rows: string[][]) => `<w:tbl>${rows.map((r) => `<w:tr>${r.map((c) => `<w:tc>${wp(c)}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>`;

/* ------------------------------------------------------------------ OLE2 writer */
export function buildCfb(entries: { path: string; data: Uint8Array }[]): ArrayBuffer {
  // Directory: root, then every storage and stream, children chained through "right".
  interface E { name: string; type: 1 | 2 | 5; data?: Uint8Array; kids: number[]; right: number; start: number; size: number }
  const dir: E[] = [{ name: "Root Entry", type: 5, kids: [], right: -1, start: 0xfffffffe, size: 0 }];
  const find = (path: string, create: boolean): number => {
    let at = 0;
    for (const part of path.split("/")) {
      let next = dir.findIndex((e, i) => i > 0 && e.name === part && dir[at].kids.includes(i));
      if (next < 0 && create) { dir.push({ name: part, type: 1, kids: [], right: -1, start: 0, size: 0 }); next = dir.length - 1; dir[at].kids.push(next); }
      at = next;
    }
    return at;
  };
  for (const e of entries) {
    const parts = e.path.split("/"), leaf = parts.pop()!;
    const parent = parts.length ? find(parts.join("/"), true) : 0;
    dir.push({ name: leaf, type: 2, data: e.data, kids: [], right: -1, start: 0, size: e.data.length });
    dir[parent].kids.push(dir.length - 1);
  }
  const SS = 512, END = 0xfffffffe, FREEc = 0xffffffff, FATc = 0xfffffffd;
  const small = dir.filter((e) => e.type === 2 && e.size < 4096), big = dir.filter((e) => e.type === 2 && e.size >= 4096);
  // Mini stream.
  const miniFat: number[] = [];
  let mini = Buffer.alloc(0);
  for (const e of small) { const n = Math.max(1, Math.ceil(e.size / 64)); e.start = miniFat.length; for (let i = 0; i < n; i++) miniFat.push(i === n - 1 ? END : miniFat.length + 1); mini = Buffer.concat([mini, Buffer.from(e.data!), Buffer.alloc(n * 64 - e.size)]); }
  const dirSectors = Math.ceil(dir.length / 4), miniFatSectors = Math.ceil(miniFat.length / 128), miniSectors = Math.ceil(mini.length / SS);
  let next = 0;
  const dirStart = next; next += dirSectors;
  const miniFatStart = miniFatSectors ? next : END; next += miniFatSectors;
  const miniStart = miniSectors ? next : END; next += miniSectors;
  for (const e of big) { e.start = next; next += Math.ceil(e.size / SS); }
  let nFat = 1;
  while (Math.ceil((next + nFat) / 128) > nFat) nFat++;
  const fatStart = next, total = next + nFat;
  const fat = Array<number>(nFat * 128).fill(FREEc);
  const link = (start: number, count: number) => { for (let i = 0; i < count; i++) fat[start + i] = i === count - 1 ? END : start + i + 1; };
  link(dirStart, dirSectors); if (miniFatSectors) link(miniFatStart, miniFatSectors); if (miniSectors) link(miniStart, miniSectors);
  for (const e of big) link(e.start, Math.ceil(e.size / SS));
  for (let i = 0; i < nFat; i++) fat[fatStart + i] = FATc;
  dir[0].start = miniStart; dir[0].size = mini.length;
  // Chain children: each entry's `right` is its next sibling.
  for (const e of dir) for (let i = 0; i < e.kids.length - 1; i++) dir[e.kids[i]].right = e.kids[i + 1];
  const out = Buffer.alloc((total + 1) * SS, 0);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(out, 0);
  out.writeUInt16LE(0x3e, 24); out.writeUInt16LE(3, 26); out.writeUInt16LE(0xfffe, 28); out.writeUInt16LE(9, 30); out.writeUInt16LE(6, 32);
  out.writeUInt32LE(nFat, 44); out.writeUInt32LE(dirStart, 48); out.writeUInt32LE(4096, 56); out.writeUInt32LE(miniFatStart, 60); out.writeUInt32LE(miniFatSectors, 64); out.writeUInt32LE(END, 68); out.writeUInt32LE(0, 72);
  for (let i = 0; i < 109; i++) out.writeUInt32LE(i < nFat ? fatStart + i : FREEc, 76 + 4 * i);
  const at = (s: number) => (s + 1) * SS;
  dir.forEach((e, i) => {
    const o = at(dirStart) + i * 128, name = Buffer.from(`${e.name}\0`, "utf16le");
    name.copy(out, o); out.writeUInt16LE(name.length, o + 64); out.writeUInt8(e.type, o + 66); out.writeUInt8(1, o + 67);
    out.writeUInt32LE(FREEc, o + 68); out.writeUInt32LE(e.right < 0 ? FREEc : e.right, o + 72); out.writeUInt32LE(e.kids.length ? e.kids[0] : FREEc, o + 76);
    out.writeUInt32LE(e.type === 1 ? 0 : e.start, o + 116); out.writeUInt32LE(e.size, o + 120);
  });
  for (let i = dir.length; i < dirSectors * 4; i++) { const o = at(dirStart) + i * 128; out.writeUInt32LE(FREEc, o + 68); out.writeUInt32LE(FREEc, o + 72); out.writeUInt32LE(FREEc, o + 76); }
  miniFat.forEach((v, i) => out.writeUInt32LE(v, at(miniFatStart) + i * 4));
  for (let i = miniFat.length; i < miniFatSectors * 128; i++) out.writeUInt32LE(FREEc, at(miniFatStart) + i * 4);
  mini.copy(out, at(miniStart));
  for (const e of big) Buffer.from(e.data!).copy(out, at(e.start));
  fat.forEach((v, i) => out.writeUInt32LE(v, at(fatStart) + i * 4));
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.length) as ArrayBuffer;
}

/* ------------------------------------------------------------------ BIFF8 (.xls) writer */
const rec = (type: number, data: Buffer) => { const h = Buffer.alloc(4); h.writeUInt16LE(type, 0); h.writeUInt16LE(data.length, 2); return Buffer.concat([h, data]); };
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const f64 = (n: number) => { const b = Buffer.alloc(8); b.writeDoubleLE(n); return b; };
const xlStr = (s: string, lenBytes: 1 | 2 = 2) => { const wide = /[^\u0000-ÿ]/.test(s); return Buffer.concat([lenBytes === 1 ? Buffer.from([s.length]) : u16(s.length), Buffer.from([wide ? 1 : 0]), Buffer.from(s, wide ? "utf16le" : "latin1")]); };

export type XlsCell = string | number | { date: number } | { rk: number } | null;
/** A one-sheet Excel 97 workbook. The shared string table is split across a CONTINUE record when `splitSst` is set. */
export function xls(rows: XlsCell[][], opts: { splitSst?: boolean; date1904?: boolean } = {}): ArrayBuffer {
  const strings: string[] = [];
  const sIdx = (s: string) => { let i = strings.indexOf(s); if (i < 0) { i = strings.length; strings.push(s); } return i; };
  const cells: Buffer[] = [];
  rows.forEach((r, ri) => r.forEach((c, ci) => {
    if (c === null) return;
    const head = Buffer.concat([u16(ri), u16(ci)]);
    if (typeof c === "string") cells.push(rec(0x00fd, Buffer.concat([head, u16(0), u32(sIdx(c))])));
    else if (typeof c === "number") cells.push(rec(0x0203, Buffer.concat([head, u16(0), f64(c)])));
    else if ("date" in c) cells.push(rec(0x0203, Buffer.concat([head, u16(1), f64(c.date)])));
    else cells.push(rec(0x027e, Buffer.concat([head, u16(0), u32((c.rk << 2) | 2)])));
  }));
  const bof = (kind: number) => rec(0x0809, Buffer.concat([u16(0x600), u16(kind), u16(0), u16(0), u32(0), u32(0)]));
  const sstBody = Buffer.concat(strings.map((s) => xlStr(s)));
  const sstHead = Buffer.concat([u32(strings.length), u32(strings.length)]);
  const sst = opts.splitSst && sstBody.length > 30
    ? (() => { // cut inside a string's characters; the continuation starts with a fresh flag byte
        const first = strings.length ? xlStr(strings[0]) : Buffer.alloc(0);
        const cut = first.length - 3 > 3 ? first.length - 2 : first.length;
        const a = sstBody.subarray(0, cut), b = sstBody.subarray(cut);
        const isWide = first[2] === 1;
        return Buffer.concat([rec(0x00fc, Buffer.concat([sstHead, a])), rec(0x003c, Buffer.concat([Buffer.from([isWide ? 1 : 0]), b]))]);
      })()
    : rec(0x00fc, Buffer.concat([sstHead, sstBody]));
  const xfs = [0, 14, 0].map((fmt) => rec(0x00e0, Buffer.concat([u16(0), u16(fmt), Buffer.alloc(16)])));
  const globalsNoSheet = [bof(0x0005), ...(opts.date1904 ? [rec(0x0022, u16(1))] : []), ...xfs];
  const sheetName = xlStr("Sheet1", 1);
  const boundLen = 4 + 8 + sheetName.length - 1; // header + offset(4) + state(1) + type(1) + cch(1) + flags(1) + chars
  const boundsheet = (off: number) => rec(0x0085, Buffer.concat([u32(off), Buffer.from([0, 0]), Buffer.from([6]), Buffer.from([0]), Buffer.from("Sheet1", "latin1")]));
  void boundLen;
  const globalsLen = Buffer.concat([...globalsNoSheet, boundsheet(0), sst, rec(0x000a, Buffer.alloc(0))]).length;
  const sheet = Buffer.concat([bof(0x0010), ...cells, rec(0x000a, Buffer.alloc(0))]);
  const stream = Buffer.concat([...globalsNoSheet, boundsheet(globalsLen), sst, rec(0x000a, Buffer.alloc(0)), sheet]);
  const padded = Buffer.concat([stream, Buffer.alloc(Math.max(0, 4096 - stream.length))]);
  return buildCfb([{ path: "Workbook", data: new Uint8Array(padded) }]);
}

/* ------------------------------------------------------------------ Outlook .msg writer */
export function msgFile(m: { subject: string; from?: string; fromName?: string; body?: string; html?: string; headers?: string; attachments?: { name: string; data: Uint8Array }[] }): ArrayBuffer {
  const u = (s: string) => new Uint8Array(Buffer.from(s, "utf16le"));
  const entries: { path: string; data: Uint8Array }[] = [{ path: "__substg1.0_0037001F", data: u(m.subject) }];
  if (m.from) entries.push({ path: "__substg1.0_0C1F001F", data: u(m.from) });
  if (m.fromName) entries.push({ path: "__substg1.0_0C1A001F", data: u(m.fromName) });
  if (m.body) entries.push({ path: "__substg1.0_1000001F", data: u(m.body) });
  if (m.html) entries.push({ path: "__substg1.0_10130102", data: new Uint8Array(Buffer.from(m.html)) });
  if (m.headers) entries.push({ path: "__substg1.0_007D001F", data: u(m.headers) });
  (m.attachments ?? []).forEach((a, i) => { const d = `__attach_version1.0_#${String(i).padStart(8, "0")}`; entries.push({ path: `${d}/__substg1.0_3707001F`, data: u(a.name) }, { path: `${d}/__substg1.0_37010102`, data: a.data }); });
  return buildCfb(entries);
}
