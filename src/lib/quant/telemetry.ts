import { D, str2, sum } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import { canonicalize } from "../canonical-json";
import { currencyDigits } from "../engine/minor";
import { isSimulated } from "../evidence";
import type { AuditFinding, Invoice } from "../types";
import { modifiedZ, robustBaseline } from "./robust";

/** Read-only figures for forensic audit mode. Nothing here changes what the rules find. */

export function outlierStats(inv: Invoice, invoices: Invoice[]) {
  const history = invoices.filter((i) => i.id !== inv.id && i.vendorId === inv.vendorId && i.currency === inv.currency && i.date < inv.date && !i.isCredit && !isSimulated(i)).map((i) => Number(i.total));
  const base = robustBaseline(history);
  if (!base) return { n: history.length, stats: null };
  const mid = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  return { n: history.length, stats: { median: base.median, mad: mid(history.map((x) => Math.abs(x - base.median))), scale: base.scale, method: base.method, z: modifiedZ(Number(inv.total), base), delta: Number(inv.total) - base.median } };
}

/** Printed figure minus recalculated figure, plus repeated lines. */
export function mathDeltas(inv: Invoice) {
  const of = (kind: "item" | "fee") => sum(inv.lineItems.filter((l) => l.kind === kind).map((l) => D(l.total)));
  const off = inv.lineItems.filter((l) => !D(l.quantity).mul(l.unitPrice).toDecimalPlaces(currencyDigits(inv.currency)).eq(D(l.total))).length;
  const seen = new Set<string>();
  const repeats = inv.lineItems.filter((l) => {
    const key = JSON.stringify([normalizeDescription(l.description), str2(D(l.quantity)), str2(D(l.unitPrice))]);
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  });
  return {
    subtotal: str2(D(inv.subtotal).minus(of("item"))),
    fees: str2(D(inv.fees).minus(of("fee"))),
    total: str2(D(inv.total).minus(D(inv.subtotal).minus(inv.discounts).plus(inv.taxAmount).plus(inv.fees))),
    linesOff: off,
    repeatedLines: repeats.length,
    repeatedAmount: str2(sum(repeats.map((l) => D(l.total)))),
  };
}

/** SHA-256 of the bill and its findings: the same inputs always give the same text. A fingerprint, not a signature. */
export async function auditFingerprint(inv: Invoice, findings: AuditFinding[]): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null; // only offered on https and localhost
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalize({ invoice: inv, findings })));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}
