/**
 * Directional rounding drift across bills, in exact integers. A single bill rounds both ways by chance; one vendor whose lines keep
 * landing on the same side of the exact product, bill after bill, is rounding in its own favour (or yours).
 *   residual = stated line total − exact (quantity × unit price), at a fixed 12-decimal scale, so no digit is lost or invented.
 * A residual smaller than one minor unit is a rounding event. Larger ones are real differences and belong to `fourWay`, not here.
 * The verdict reuses `classifyDrift` (exact binomial sign test) so there is one test for "too one-sided", not two.
 */
import { normalizeVendor } from "../audit/normalize";
import type { Invoice, InvoiceLineItem } from "../types";
import { parseExact } from "./alloc";
import { classifyDrift, type DriftReport } from "./residuals";
import { currencyDigits } from "./minor";

const ZERO = BigInt(0), ONE = BigInt(1), SCALE = 12;
const pow10 = (n: number) => BigInt(10) ** BigInt(n);

/** Signed residual at 10^-12 of the currency unit, or null when a figure is not a plain decimal or is too fine to hold exactly. */
export function lineResidual(l: Pick<InvoiceLineItem, "quantity" | "unitPrice" | "total">): bigint | null {
  const q = parseExact(l.quantity), u = parseExact(l.unitPrice), t = parseExact(l.total);
  if (!q || !u || !t) return null;
  const ps = q.scale + u.scale;
  if (ps > SCALE || t.scale > SCALE) return null;
  return t.n * pow10(SCALE - t.scale) - q.n * u.n * pow10(SCALE - ps);
}

export interface BillDrift { id: string; up: number; down: number; /** Net residual, in the currency's units. */ net: string }
export interface VendorDrift extends DriftReport {
  vendor: string; currency: string; bills: number;
  /** Who the rounding favours: the vendor (billed more than the exact product) or you. */
  favours: "vendor" | "customer" | "neither";
  /** Σ residual across every bill, in the currency's units, trimmed to six decimals. */
  exactNet: string;
  perBill: BillDrift[];
}

const abs = (n: bigint) => (n < ZERO ? -n : n);
const fmt = (n: bigint) => {
  const neg = n < ZERO, s = abs(n).toString().padStart(SCALE + 1, "0"), whole = s.slice(0, -SCALE), frac = s.slice(-SCALE).slice(0, 6).replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
};

/** Rounding events of one bill: each item or fee line whose stated total is off the exact product by less than one minor unit, and not zero. */
export function billEvents(inv: Pick<Invoice, "currency" | "lineItems">): bigint[] {
  const oneMinor = pow10(SCALE - currencyDigits(inv.currency)), out: bigint[] = [];
  for (const l of inv.lineItems) {
    if (l.kind !== "item" && l.kind !== "fee") continue;
    const r = lineResidual(l);
    if (r !== null && r !== ZERO && abs(r) < oneMinor) out.push(r);
  }
  return out;
}

/** One report per vendor and currency, in a fixed order (vendor, then currency). Bills in different currencies are never pooled. */
export function driftByVendor(invoices: readonly Invoice[]): VendorDrift[] {
  const groups = new Map<string, { vendor: string; currency: string; bills: Invoice[] }>();
  for (const inv of invoices) {
    const key = `${normalizeVendor(inv.vendorName)}\u0000${inv.currency}`;
    const g = groups.get(key) ?? { vendor: inv.vendorName, currency: inv.currency, bills: [] };
    g.bills.push(inv); groups.set(key, g);
  }
  return [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, g]) => {
    const perBill: BillDrift[] = [], all: bigint[] = [];
    let net = ZERO;
    for (const b of [...g.bills].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))) {
      const ev = billEvents(b), bn = ev.reduce((a, c) => a + c, ZERO);
      perBill.push({ id: b.id, up: ev.filter((e) => e > ZERO).length, down: ev.filter((e) => e < ZERO).length, net: fmt(bn) });
      for (const e of ev) all.push(e > ZERO ? ONE : -ONE);
      net += bn;
    }
    const base = classifyDrift(all, g.currency);
    // "Across bills" means more than one bill carried an event; one lopsided bill is that bill's own business.
    const spread = perBill.filter((p) => p.up + p.down > 0).length;
    const verdict = base.verdict === "systematic_bias" && spread < 2 ? "rounding" : base.verdict;
    const favours = verdict !== "systematic_bias" ? "neither" : net > ZERO ? "vendor" : net < ZERO ? "customer" : "neither";
    return { ...base, verdict, vendor: g.vendor, currency: g.currency, bills: g.bills.length, favours, exactNet: fmt(net), perBill };
  });
}
