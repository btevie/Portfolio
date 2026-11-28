import { D } from "./audit/money";
import { parseISO } from "./audit/normalize";
import type { ISODate } from "./types";

export interface DebitRow { date: ISODate; counterparty: string; amount: string; description?: string }
export interface DebitAlert { counterparty: string; date: ISODate; amount: string; previous: string; increase: string; pct: string; refundBy: ISODate; daysLeft: number; urgent: boolean }

/** SEPA Core direct debits can be refunded for 8 weeks after the debit, no questions asked. */
export const REFUND_WINDOW_DAYS = 56;
const addDays = (d: ISODate, n: number): ISODate => new Date((parseISO(d) ?? 0) + n * 86_400_000).toISOString().slice(0, 10);
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Debits (positive amounts = money out) that rose versus the same payee's previous debit. Needs at least two debits per payee. */
export function debitIncreases(rows: DebitRow[], asOf: ISODate, minPct = 3, minAbs = "1.00"): DebitAlert[] {
  const today = parseISO(asOf);
  if (today === null) return [];
  const byPayee = new Map<string, DebitRow[]>();
  for (const r of rows) {
    if (parseISO(r.date) === null || !D(r.amount).gt(0)) continue;
    const k = key(r.counterparty);
    if (k) byPayee.set(k, [...(byPayee.get(k) ?? []), r]);
  }
  const out: DebitAlert[] = [];
  for (const list of byPayee.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    if (list.length < 2) continue;
    const last = list[list.length - 1], prev = list[list.length - 2];
    const inc = D(last.amount).minus(prev.amount);
    const pct = D(prev.amount).gt(0) ? inc.div(prev.amount).times(100) : D(0);
    if (inc.lt(minAbs) || pct.lt(minPct)) continue;
    const refundBy = addDays(last.date, REFUND_WINDOW_DAYS);
    const daysLeft = Math.round(((parseISO(refundBy) ?? 0) - today) / 86_400_000);
    if (daysLeft < 0) continue;
    out.push({ counterparty: last.counterparty, date: last.date, amount: D(last.amount).toFixed(2), previous: D(prev.amount).toFixed(2), increase: inc.toFixed(2), pct: pct.toFixed(1), refundBy, daysLeft, urgent: daysLeft <= 14 });
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft);
}

/** ING-style export (Datum;Naam / Omschrijving;...;Af Bij;Bedrag (EUR)) and generic date/name/amount CSVs; semicolon or comma, decimal comma allowed. */
export function parseBankCsv(text: string): DebitRow[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const sep = (lines[0].match(/;/g)?.length ?? 0) >= (lines[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const split = (l: string) => { const out: string[] = []; let cur = "", q = false; for (const c of l) { if (c === '"') q = !q; else if (c === sep && !q) { out.push(cur); cur = ""; } else cur += c; } out.push(cur); return out.map((x) => x.trim()); };
  const head = split(lines[0]).map((h) => h.toLowerCase());
  const col = (re: RegExp) => head.findIndex((h) => re.test(h));
  const iDate = col(/^(datum|date|boekdatum)/), iName = col(/(naam|name|tegenpartij|counterparty|omschrijving)/), iAmt = col(/(bedrag|amount)/), iDir = col(/(af.?bij|debit.?credit)/), iDesc = col(/(mededelingen|omschrijving|description)/);
  if (iDate < 0 || iName < 0 || iAmt < 0) return [];
  const rows: DebitRow[] = [];
  for (const l of lines.slice(1)) {
    const c = split(l);
    const raw = (c[iDate] ?? "").replace(/\D/g, "");
    const date = raw.length === 8 ? (raw.startsWith("20") ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6)}` : `${raw.slice(4)}-${raw.slice(2, 4)}-${raw.slice(0, 2)}`) : (c[iDate] ?? "");
    let amt = (c[iAmt] ?? "").replace(/[^0-9,.\-]/g, "");
    amt = amt.includes(",") ? amt.replace(/\./g, "").replace(",", ".") : amt;
    if (!/^-?\d+(\.\d+)?$/.test(amt)) continue;
    const out = iDir >= 0 ? /^(af|debit|d)$/i.test(c[iDir] ?? "") : amt.startsWith("-");
    if (!out) continue;
    rows.push({ date: date as ISODate, counterparty: c[iName] ?? "", amount: amt.replace("-", ""), description: iDesc >= 0 ? c[iDesc] : undefined });
  }
  return rows;
}
