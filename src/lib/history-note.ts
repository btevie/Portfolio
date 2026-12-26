import { isEarlier } from "./audit/history";
import { normalizeVendor } from "./audit/normalize";
import { isVerified } from "./audit/verified";
import { isSimulated } from "./evidence";
import type { BaselinePolicy } from "./audit/types";
import type { Invoice } from "./types";

/** "Compared with 4 earlier bills; 2 left out: 1 not verified, 1 voided." `used` is what the price check really compared with. */
export function historyNote(inv: Invoice, invoices: Invoice[], policy: BaselinePolicy, used: number): string | null {
  const vendor = normalizeVendor(inv.vendorName);
  const earlier = invoices.filter((o) => o.id !== inv.id && !o.isCredit && !isSimulated(o) && o.currency === inv.currency && normalizeVendor(o.vendorName) === vendor && isEarlier(o, inv));
  if (!earlier.length) return null;
  const why = new Map<string, number>();
  const add = (k: string, n = 1) => why.set(k, (why.get(k) ?? 0) + n);
  let kept = 0;
  for (const o of earlier) {
    if (o.voided) add("voided");
    else if (!isVerified(o)) add("not verified");
    else if (o.excludeFromHistory) add("left out by you");
    else if (policy.exclude.has(o.id)) add("disputed, reversed or unreadable");
    else kept++;
  }
  if (kept > used) add("repeat copies or older than the comparison window", kept - used);
  const out = earlier.length - used;
  const head = `Compared with ${used} earlier bill${used === 1 ? "" : "s"}`;
  return out > 0 && why.size ? `${head}; ${out} left out: ${[...why].map(([k, n]) => `${n} ${k}`).join(", ")}.` : `${head}.`;
}
