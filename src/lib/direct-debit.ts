import { D } from "./audit/money";
import { parseISO } from "./audit/normalize";
import type { ISODate } from "./types";
import { parseStatement, type SignConvention } from "./payments/match";
import { payeeKey } from "./payments/subscriptions";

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

/** Dutch exports with an "Af/Bij" (debit/credit) column, e.g. ING: the shared statement reader doesn't understand that layout. */
function parseAfBij(text: string): DebitRow[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const sep = (lines[0].match(/;/g)?.length ?? 0) >= (lines[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const split = (l: string) => { const out: string[] = []; let cur = "", q = false; for (const c of l) { if (c === '"') q = !q; else if (c === sep && !q) { out.push(cur); cur = ""; } else cur += c; } out.push(cur); return out.map((x) => x.trim()); };
  const head = split(lines[0]).map((h) => h.toLowerCase());
  const iDate = head.findIndex((h) => /^(datum|boekdatum)/.test(h)), iName = head.findIndex((h) => /(naam|tegenpartij|omschrijving)/.test(h)), iAmt = head.findIndex((h) => /bedrag/.test(h)), iDir = head.findIndex((h) => /af.?bij/.test(h));
  if (iDate < 0 || iName < 0 || iAmt < 0 || iDir < 0) return [];
  const rows: DebitRow[] = [];
  for (const l of lines.slice(1)) {
    const c = split(l);
    if (!/^af$/i.test(c[iDir] ?? "")) continue;
    const raw = (c[iDate] ?? "").replace(/\D/g, "");
    if (raw.length !== 8) continue;
    const date = raw.startsWith("20") ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6)}` : `${raw.slice(4)}-${raw.slice(2, 4)}-${raw.slice(0, 2)}`;
    const amt = (c[iAmt] ?? "").replace(/[^0-9,.]/g, "").replace(/\./g, "").replace(",", ".");
    if (/^\d+(\.\d+)?$/.test(amt)) rows.push({ date: date as ISODate, counterparty: payeeKey(c[iName] ?? "") || (c[iName] ?? ""), amount: amt });
  }
  return rows;
}

/** Any bank layout via the app's statement reader; falls back to the Af/Bij layout. When the sign convention is ambiguous the reader's own best guess is used. */
export function parseBankCsv(text: string, convention?: SignConvention): DebitRow[] {
  let p = parseStatement(text, { convention });
  if (p.ambiguous) p = parseStatement(text, { convention: p.suggested ?? "negative-out" });
  const rows = p.txs.map((t) => ({ date: t.date as ISODate, counterparty: payeeKey(t.description) || t.description, amount: String(Math.abs(Number(t.amount))), description: t.description }));
  return rows.length ? rows : parseAfBij(text);
}
