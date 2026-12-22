import { canonical, sha256Hex } from "@/lib/state-ledger";
import type { QuantAuditInput } from "./types";

// Records are replaced, never edited, so each one is hashed once however many bills are opened.
const digests = new WeakMap<object, string>();
function digest(o: object): string {
  let d = digests.get(o);
  if (!d) digests.set(o, (d = sha256Hex(canonical(o))));
  return d;
}
const each = (list: readonly object[]) => list.map(digest);

/** SHA-256 over everything an engine can read. The order of bills is kept: some engines break date ties by it. */
export function inputHash(i: QuantAuditInput): string {
  return sha256Hex(canonical({
    bill: i.invoiceId, invoices: each(i.invoices), recovery: each(i.recovery), vendors: each(i.vendors),
    medical: Object.keys(i.medicalBills).sort().map((id) => [id, digest(i.medicalBills[id])]),
    open: each(i.open), today: i.today, debit: i.debitDate ?? "", limit: i.approvalLimit ?? 0, dupDays: i.dupDays,
  }));
}
