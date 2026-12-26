/**
 * Bank payments against bills where one does not equal the other: a bill paid in up to six transfers, or one transfer that
 * covers several bills. Only exact sums with a single possible answer are reported, and nothing is marked paid.
 */
import { D } from "../audit/money";
import { normalizeVendor, parseISO } from "../audit/normalize";
import { matchItems, type MatchItem } from "../engine/assign";
import { currencyDigits } from "../engine/minor";
import { isSimulated } from "../evidence";
import { cents } from "../recon/common";
import type { Invoice } from "../types";
import { vendorInMemo, type BankTx } from "./match";

export interface Settlement { kind: "parts" | "combined"; vendorName: string; currency: string; bills: Invoice[]; txs: BankTx[] }

export function findSplitSettlements(txs: BankTx[], invoices: Invoice[]): Settlement[] {
  const groups = new Map<string, Invoice[]>();
  for (const i of invoices) {
    if (i.isCredit || i.voided || isSimulated(i)) continue;
    const k = `${normalizeVendor(i.vendorName)}|${i.currency}`;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const out: Settlement[] = [], taken = new Set<number>();
  for (const bills of groups.values()) {
    const currency = bills[0].currency;
    // Matched in the currency's own smallest unit, so a third decimal (KWD, BHD) is never rounded away.
    const unit = D(10).pow(Math.max(0, currencyDigits(currency) - 2));
    const mine = txs.filter((t) => !taken.has(t.line) && (!t.currency || t.currency === currency) && vendorInMemo(t, bills[0]));
    if (!mine.length) continue;
    const bill = new Map(bills.map((b) => [b.id, b])), tx = new Map(mine.map((t) => [String(t.line), t]));
    const item = (id: string, amount: string, date: string): MatchItem => ({ id, minor: cents(D(amount).times(unit)), date });
    // Money cannot pay a bill that had not been issued yet.
    const found = matchItems(
      bills.map((b) => item(b.id, b.total, b.date)),
      mine.map((t) => item(String(t.line), t.amount, t.date)),
      (b, t) => (parseISO(t.date ?? "") ?? 0) >= (parseISO(b.date ?? "") ?? 0),
    );
    for (const s of found.splits) {
      if (s.ambiguous) continue;
      const parts = s.side === "left";
      const settlement: Settlement = { kind: parts ? "parts" : "combined", vendorName: bills[0].vendorName, currency, bills: (parts ? [s.one] : s.parts).map((id) => bill.get(id)!), txs: (parts ? s.parts : [s.one]).map((id) => tx.get(id)!).sort((a, b) => a.date.localeCompare(b.date)) };
      for (const t of settlement.txs) taken.add(t.line);
      out.push(settlement);
    }
  }
  return out;
}
