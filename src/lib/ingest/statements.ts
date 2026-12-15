/**
 * Bank and card statement files that are not CSV: OFX and QBO (Open Financial Exchange) and QIF (Quicken). They are turned into a CSV with
 * separate Debit and Credit columns, so no "which sign means paid out?" guess is ever needed. Amounts are copied as written.
 */
import { toAmount } from "../payments/match";

export interface StatementCsv { csv: string; rows: number; currency?: string; notes: string[] }

const q = (c: string) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
const HEADER = "Date,Description,Debit,Credit,Reference,Currency";

function isoFromParts(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
}

/** OFX dates: YYYYMMDD with an optional time and zone. The calendar day as printed is kept (no time-zone shifting). */
export const ofxDate = (s: string): string | null => { const m = /^(\d{4})(\d{2})(\d{2})/.exec(s.trim()); return m ? isoFromParts(+m[1], +m[2], +m[3]) : null; };

function money(raw: string): { debit: string; credit: string } | null {
  const a = toAmount(raw.replace(/\s/g, ""));
  if (a === null) return null;
  const neg = a.startsWith("-"), abs = neg ? a.slice(1) : a;
  return neg ? { debit: abs, credit: "" } : { debit: "", credit: abs };
}

export function looksLikeOfx(text: string): boolean { return /<OFX\b|OFXHEADER:|<STMTTRN>/i.test(text.slice(0, 200_000)); }

export function ofxToStatement(text: string): StatementCsv {
  if (!looksLikeOfx(text)) throw new Error("This is not an OFX/QBO bank file (no transactions section found).");
  const notes: string[] = [];
  const cur = /<CURDEF>\s*([A-Za-z]{3})/i.exec(text)?.[1]?.toUpperCase();
  const blocks = text.split(/<STMTTRN>/i).slice(1, 50_001);
  const tag = (block: string, name: string) => new RegExp(`<${name}>\\s*([^<\\r\\n]*)`, "i").exec(block)?.[1]?.trim() ?? "";
  const rows: string[] = [];
  let skipped = 0;
  for (const raw of blocks) {
    const block = raw.split(/<\/STMTTRN>|<\/BANKTRANLIST>|<\/CCSTMTRS>/i)[0];
    const date = ofxDate(tag(block, "DTPOSTED") || tag(block, "DTUSER")), amt = money(tag(block, "TRNAMT"));
    if (!date || !amt) { skipped++; continue; }
    const name = tag(block, "NAME") || tag(block, "PAYEE"), memo = tag(block, "MEMO");
    const description = [...new Set([name, memo].filter(Boolean))].join(" ") || tag(block, "TRNTYPE") || "Transaction";
    const ref = tag(block, "CHECKNUM") || tag(block, "REFNUM") || tag(block, "FITID");
    const c = tag(block, "CURRENCY") ? /([A-Za-z]{3})/.exec(tag(block, "CURRENCY"))?.[1]?.toUpperCase() ?? cur : cur;
    rows.push([date, description, amt.debit, amt.credit, ref, c ?? ""].map(q).join(","));
  }
  if (!rows.length) throw new Error("No transactions could be read from this bank file.");
  if (skipped) notes.push(`${skipped} transaction${skipped === 1 ? " was" : "s were"} left out because the date or amount could not be read.`);
  return { csv: [HEADER, ...rows].join("\n"), rows: rows.length, currency: cur, notes };
}

export function looksLikeQif(text: string): boolean { return /^\s*!Type:/im.test(text.slice(0, 20_000)) || /^D\S.*\r?\n(?:[A-Z].*\r?\n)*\^/m.test(text.slice(0, 20_000)); }

export function qifToStatement(text: string): StatementCsv {
  if (!looksLikeQif(text)) throw new Error("This is not a QIF file (no !Type header or transactions found).");
  interface Tx { d?: string; t?: string; p?: string; m?: string; n?: string }
  const txs: Tx[] = [];
  let cur: Tx = {};
  for (const line of text.split(/\r?\n/).slice(0, 200_000)) {
    if (!line) continue;
    const code = line[0], v = line.slice(1).trim();
    if (code === "!") continue;
    if (code === "^") { if (cur.d || cur.t) txs.push(cur); cur = {}; continue; }
    if (code === "D") cur.d = v; else if (code === "T" || code === "U") cur.t ??= v; else if (code === "P") cur.p = v; else if (code === "M") cur.m = v; else if (code === "N") cur.n = v;
  }
  if (cur.d || cur.t) txs.push(cur);
  const parts = txs.map((t) => /^(\d{1,2})\s*[/.\-]\s*(\d{1,2})\s*(?:[/.\-']\s*(\d{2,4}))$/.exec((t.d ?? "").replace(/\s+/g, " ").replace(/'\s*/g, "/")));
  const first = parts.filter((p): p is RegExpExecArray => !!p);
  const dayFirst = first.some((p) => +p[1] > 12), monthFirst = first.some((p) => +p[2] > 12);
  const notes: string[] = [];
  if (dayFirst && monthFirst) throw new Error("The dates in this QIF file are inconsistent (some day-first, some month-first). Export it again from your bank.");
  const order = dayFirst ? "dmy" : "mdy";
  if (!dayFirst && !monthFirst && first.some((p) => +p[1] <= 12 && +p[2] <= 12 && p[1] !== p[2])) notes.push("The dates in this file could be month/day or day/month. They were read as month/day/year (the QIF standard). Check them against your statement.");
  const rows: string[] = [];
  let skipped = 0;
  txs.forEach((t, i) => {
    const m = parts[i];
    let date: string | null = null;
    if (m) { let y = +m[3]; if (m[3].length === 2) y += y < 70 ? 2000 : 1900; date = order === "dmy" ? isoFromParts(y, +m[2], +m[1]) : isoFromParts(y, +m[1], +m[2]); }
    else { const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t.d ?? ""); if (iso) date = isoFromParts(+iso[1], +iso[2], +iso[3]); }
    const amt = money(t.t ?? "");
    if (!date || !amt) { skipped++; return; }
    rows.push([date, [t.p, t.m].filter(Boolean).join(" ") || "Transaction", amt.debit, amt.credit, t.n ?? "", ""].map(q).join(","));
  });
  if (!rows.length) throw new Error("No transactions could be read from this QIF file.");
  if (skipped) notes.push(`${skipped} transaction${skipped === 1 ? " was" : "s were"} left out because the date or amount could not be read.`);
  return { csv: [HEADER, ...rows].join("\n"), rows: rows.length, notes };
}
