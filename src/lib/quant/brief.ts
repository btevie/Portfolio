import { D, formatMoney } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import type { AuditFinding, Invoice } from "../types";

/** Plain statements of fact from the user's own bills, to paste into a dispute. No outside figures. */
export function disputeFacts(inv: Invoice, history: Invoice[], findingsByInvoice: Record<string, AuditFinding[]>): string[] {
  const same = history.filter((i) => i.vendorId === inv.vendorId && i.currency === inv.currency && !i.isCredit && i.date <= inv.date);
  const out: string[] = [];
  const yearAgo = `${Number(inv.date.slice(0, 4)) - 1}${inv.date.slice(4)}`;
  const old = same.filter((i) => i.id !== inv.id && i.date <= yearAgo).sort((a, b) => b.date.localeCompare(a.date));
  for (const l of inv.lineItems) {
    const k = normalizeDescription(l.description);
    const before = old.flatMap((i) => i.lineItems.filter((x) => normalizeDescription(x.description) === k).map((x) => ({ i, x })))[0];
    if (!before || D(before.x.unitPrice).lte(0) || D(l.unitPrice).lte(D(before.x.unitPrice))) continue;
    const pct = D(l.unitPrice).div(D(before.x.unitPrice)).minus(1).times(100).toFixed(1);
    out.push(`The unit price of "${l.description}" rose ${pct}%, from ${formatMoney(before.x.unitPrice, inv.currency)} on ${before.i.date} to ${formatMoney(l.unitPrice, inv.currency)} on ${inv.date}.`);
  }
  const last = [...same].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  const dup = last.filter((i) => (findingsByInvoice[i.id] ?? []).some((f) => f.ruleId === "duplicate_line")).length;
  if (dup) out.push(`${dup} of the last ${last.length} bills have a possible duplicate line.`);
  return out;
}
