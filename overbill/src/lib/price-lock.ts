import { normalizeDescription } from "./audit/normalize";
import { D } from "./audit/money";
import { findingsForLine } from "./engagement";
import { lockKey, lockMatch } from "./lock-key";
import type { AuditFinding, ContractRate, Invoice, InvoiceLineItem } from "./types";

export { lockKey, lockMatch };

/** Lines whose price the person can lock: nothing flagged, a real price, and no agreed rate for them yet. One per item. */
export function lockableLines(inv: Invoice, findings: AuditFinding[], rates: ContractRate[]): InvoiceLineItem[] {
  const mine = rates.filter((r) => r.vendorId === inv.vendorId && r.currency === inv.currency);
  const seen = new Set<string>();
  return inv.lineItems.filter((l) => {
    const key = lockKey(l.description);
    if (l.kind !== "item" || key.length < 3 || seen.has(key) || !D(l.unitPrice).gt(0) || !D(l.quantity).gt(0)) return false;
    if (findingsForLine(l, findings).length) return false;
    if (mine.some((r) => (r.exact ? lockKey(r.match) === key : normalizeDescription(l.description).includes(normalizeDescription(r.match))))) return false;
    seen.add(key);
    return true;
  });
}

/** How many lines of this bill were held against a price the person locked earlier. */
export function lockedLineCount(inv: Invoice, rates: ContractRate[]): number {
  const keys = new Set(rates.filter((r) => r.exact && r.vendorId === inv.vendorId && r.currency === inv.currency && (!r.validFrom || r.validFrom <= inv.date) && !r.note?.endsWith(`invoice ${inv.number}`)).map((r) => lockKey(r.match)));
  return inv.lineItems.filter((l) => keys.has(lockKey(l.description))).length;
}
