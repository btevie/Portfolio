/**
 * Two more bank statement formats that banks around the world hand out: ISO 20022 camt (the XML standard behind SEPA, SWIFT and most new
 * bank exports) and MT940 (the older SWIFT text format). Like OFX and QIF they become a CSV with separate Debit and Credit columns, so no
 * "which sign means paid out?" guess is ever needed. Amounts are copied as written; nothing is fetched or run.
 */
import type { StatementCsv } from "./statements";
import { local, tokens } from "./xml-lite";

const q = (c: string) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
const HEADER = "Date,Description,Debit,Credit,Reference,Currency";
const MAX_ROWS = 50_000;
const MAX_LINES = 400_000;
const TOO_BIG = "This statement is too large to read in full, so nothing was imported. Split it into shorter date ranges and add each one.";

function isoFromParts(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
}
const AMOUNT = /^\d{1,15}(?:\.\d{1,5})?$/;
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

// ---- ISO 20022 camt.052 / camt.053 / camt.054 ----

export function looksLikeCamt(text: string): boolean { return /<(?:\w+:)?(?:BkToCstmrStmt|BkToCstmrAcctRpt|BkToCstmrDbtCdtNtfctn)\b/.test(text.slice(0, 20_000)); }

export function camtToStatement(text: string): StatementCsv {
  if (!looksLikeCamt(text)) throw new Error("This is not an ISO 20022 (camt) bank statement.");
  const notes: string[] = [];
  const rows: string[] = [];
  let skipped = 0, pending = 0, reversals = 0;
  let stmtCur = "";
  interface E { amt: string; cur: string; dir: string; date: string; parties: string[]; text: string[]; ref: string; rev: boolean; sts: string }
  let e: E | null = null;
  const path: string[] = [];
  const flush = (x: E) => {
    const amt = AMOUNT.test(x.amt) ? x.amt : "";
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(x.date);
    const date = m ? isoFromParts(+m[1], +m[2], +m[3]) : null;
    if (!amt || !date || (x.dir !== "CRDT" && x.dir !== "DBIT")) { skipped++; return; }
    if (x.sts && x.sts !== "BOOK") pending++;
    if (x.rev) reversals++;
    // CdtDbtInd already states which way this entry moves money, including when it reverses an earlier one.
    const credit = x.dir === "CRDT";
    const description = [...new Set([...x.parties, ...x.text].map(clean).filter(Boolean))].join(" ") || "Transaction";
    if (rows.length >= MAX_ROWS) throw new Error(TOO_BIG);
    rows.push([date, description, credit ? "" : amt, credit ? amt : "", x.ref, x.cur || stmtCur].map(q).join(","));
  };
  for (const t of tokens(text)) {
    if (t.kind === "open") {
      path.push(local(t.name));
      const n = local(t.name);
      if (n === "Ntry") e = { amt: "", cur: "", dir: "", date: "", parties: [], text: [], ref: "", rev: false, sts: "" };
      else if (e && n === "Amt" && path[path.length - 2] === "Ntry") e.cur = (t.attrs.Ccy ?? "").toUpperCase();
      else if (n === "Amt" && !e && path.includes("Stmt")) stmtCur ||= (t.attrs.Ccy ?? "").toUpperCase();
      continue;
    }
    if (t.kind === "self") continue;
    if (t.kind === "close") {
      if (local(t.name) === "Ntry" && e) { flush(e); e = null; }
      path.pop();
      continue;
    }
    if (!e) { if (path[path.length - 1] === "Ccy" && /^[A-Za-z]{3}$/.test(t.text.trim())) stmtCur ||= t.text.trim().toUpperCase(); continue; }
    const v = t.text.trim();
    if (!v) continue;
    const n = path[path.length - 1], parent = path[path.length - 2] ?? "", up = path.join("/");
    if (n === "Amt" && parent === "Ntry") e.amt = v;
    else if (n === "CdtDbtInd" && parent === "Ntry") e.dir = v.toUpperCase();
    else if (n === "RvslInd" && parent === "Ntry") e.rev = /^(true|1)$/i.test(v);
    else if (n === "Cd" && parent === "Sts") e.sts = v.toUpperCase();
    else if (n === "Sts" && parent === "Ntry") e.sts = v.toUpperCase();
    else if (n === "Dt" && /BookgDt$/.test(up.replace(/\/Dt$/, ""))) e.date = v;
    else if (n === "Dt" && /ValDt$/.test(up.replace(/\/Dt$/, ""))) e.date ||= v;
    else if (n === "DtTm" && /BookgDt\/DtTm$/.test(up)) e.date ||= v;
    else if (n === "Nm" && /(Cdtr|Dbtr)\/Nm$/.test(up)) e.parties.push(v);
    else if (n === "Ustrd") e.text.push(v);
    else if (n === "AddtlNtryInf" || n === "AddtlTxInf") e.text.push(v);
    else if (n === "Ref" && /Strd\/CdtrRefInf\/Ref$/.test(up)) e.text.push(v);
    else if ((n === "EndToEndId" || n === "AcctSvcrRef" || n === "NtryRef") && !e.ref && v !== "NOTPROVIDED") e.ref = v;
  }
  if (!rows.length) throw new Error("No transactions could be read from this bank file.");
  if (skipped) notes.push(`${skipped} transaction${skipped === 1 ? " was" : "s were"} left out because the date or amount could not be read.`);
  if (pending) notes.push(`${pending} transaction${pending === 1 ? " is" : "s are"} not booked yet (pending). They are included; check them against your statement.`);
  if (reversals) notes.push(`${reversals} reversal${reversals === 1 ? " was" : "s were"} included, with the direction the bank states.`);
  return { csv: [HEADER, ...rows].join("\n"), rows: rows.length, currency: stmtCur || undefined, notes };
}

// ---- SWIFT MT940 ----

export function looksLikeMt940(text: string): boolean { const h = text.slice(0, 50_000); return /^:20:/m.test(h) && /^:61:/m.test(h) || /^:60[FM]:/m.test(h) && /^:61:/m.test(h); }

export function mt940ToStatement(text: string): StatementCsv {
  if (!looksLikeMt940(text)) throw new Error("This is not an MT940 bank statement (no :61: transaction lines found).");
  const notes: string[] = [];
  const lines = text.replace(/\r\n?/g, "\n").replace(/\{[1235]:[^}\n]*\}/g, "").replace(/\{4:/, "").split("\n");
  if (lines.length > MAX_LINES) throw new Error(TOO_BIG);
  interface Tx { value: string; entry: string; mark: string; amt: string; ref: string; info: string[]; cur: string }
  const txs: Tx[] = [];
  let cur: Tx | null = null, inInfo = false, currency = "";
  for (const raw of lines) {
    const line = raw.trimEnd();
    const tag = /^:(\d{2}[A-Z]?):(.*)$/.exec(line);
    if (tag) {
      inInfo = false;
      if (tag[1] === "60F" || tag[1] === "60M") currency = /^[CD]\d{6}([A-Z]{3})/.exec(tag[2])?.[1] ?? currency;
      if (tag[1] === "61") {
        const m = /^(\d{6})(\d{4})?(R?[DC])[A-Z]?(\d[\d,]*)[NFS][A-Z0-9]{3}([^\n]*)$/.exec(tag[2]);
        cur = m ? { value: m[1], entry: m[2] ?? "", mark: m[3], amt: m[4], ref: m[5].split("//")[0].trim(), info: [], cur: currency } : null;
        if (cur) txs.push(cur); else txs.push({ value: "", entry: "", mark: "", amt: "", ref: "", info: [], cur: currency });
        cur = txs[txs.length - 1];
      } else if (tag[1] === "86" && cur) { inInfo = true; cur.info.push(tag[2]); }
      else if (tag[1] !== "61") cur = tag[1] === "86" ? cur : null;
      continue;
    }
    if (line.startsWith("-}") || line === "-" || line.startsWith("}")) { cur = null; inInfo = false; continue; }
    if (cur && inInfo) cur.info.push(line);
    else if (cur && line && !cur.info.length && /^[A-Za-z0-9 /]/.test(line)) cur.ref += ` ${line.trim()}`; // the second line of :61: (bank details)
  }
  const rows: string[] = [];
  let skipped = 0;
  for (const t of txs) {
    const yy = +t.value.slice(0, 2), y = yy < 70 ? 2000 + yy : 1900 + yy;
    const date = t.value ? isoFromParts(y, +t.value.slice(2, 4), +t.value.slice(4, 6)) : null;
    const amount = t.amt.replace(",", ".").replace(/\.$/, "");
    if (!date || !AMOUNT.test(amount)) { skipped++; continue; }
    const credit = t.mark === "C" || t.mark === "RD"; // a reversal of a debit pays money back in
    // Structured :86: text (?20 ?21 or /KEY/value) is flattened to plain words.
    const description = clean(t.info.join(" ").replace(/\?\d{2}/g, " ").replace(/\/[A-Z]{3,4}\//g, " ")) || "Transaction";
    const ref = t.ref.split(/\s+/)[0] === "NONREF" ? "" : t.ref.split(/\s+/)[0] ?? "";
    if (rows.length >= MAX_ROWS) throw new Error(TOO_BIG);
    rows.push([date, description, credit ? "" : amount, credit ? amount : "", ref, t.cur].map(q).join(","));
  }
  if (!rows.length) throw new Error("No transactions could be read from this bank file.");
  if (skipped) notes.push(`${skipped} transaction${skipped === 1 ? " was" : "s were"} left out because the date or amount could not be read.`);
  const currencies = new Set(txs.map((t) => t.cur));
  return { csv: [HEADER, ...rows].join("\n"), rows: rows.length, currency: currencies.size === 1 ? currency || undefined : undefined, notes };
}
