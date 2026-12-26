import { D } from "./audit/money";
import { residualOf } from "./audit/verified";
import { mulMinor, toMinor } from "./engine/minor";
import type { Invoice } from "./types";

/** The proof that a bill's own figures meet, to the cent, or null. Nothing is said unless every line and the total agree exactly. */
export function addsUp(inv: Invoice): string | null {
  const r = residualOf(inv);
  if (!r || r.residualMinor !== BigInt(0)) return null;
  if (inv.lineItems.some((l) => mulMinor(l.quantity, l.unitPrice, inv.currency) !== toMinor(l.total, inv.currency))) return null;
  const tax = D(inv.taxAmount || "0").gt(0), off = D(inv.discounts || "0").gt(0);
  // When the prices already include the tax, the lines reach the total without it, and the sentence must not claim it was added.
  const taxIncluded = tax && toMinor(r.expected, inv.currency) === toMinor(inv.total, inv.currency) && inv.lineItems.reduce((a, l) => a.plus(D(l.total)), D(0)).minus(D(inv.discounts || "0")).eq(D(inv.total));
  const parts = ["Lines", ...(tax && !taxIncluded ? ["tax"] : []), ...(off ? ["discounts"] : []), ...(inv.retention ? ["the amount held back"] : [])];
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `${list} add up to the total, to the cent.${taxIncluded ? " Tax is included in the prices." : ""}`;
}
