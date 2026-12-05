import { D } from "../../audit/money";
import { normalizeDescription, normalizeVendor } from "../../audit/normalize";
import type { Invoice, MedicalBill } from "../../types";
import { toCents } from "./core";

export type NodeKind = "vendor" | "code" | "tax" | "rail" | "eob";
export interface Node { id: string; kind: NodeKind; label: string; centrality: number }
export interface Leak { kind: "shared_fee" | "tax_mismatch"; label: string; currency: string; vendors: string[]; invoiceIds: string[]; cents: number }
export interface Network { nodes: Node[]; edges: number; leaks: Leak[] }

/** Invoices carry no payment-rail field, so a rail is only recorded when a line names one. */
const RAILS: [string, RegExp][] = [["SEPA direct debit", /direct debit|incasso|sepa/i], ["Card", /credit ?card|card (fee|surcharge)/i], ["PayPal", /paypal/i], ["iDEAL", /ideal\b/i]];

/** Cents the stated tax is off the stated rate, or 0 when it fits (with or without fees taxed) or cannot be judged. */
export function taxMismatchCents(i: Invoice): number {
  if (i.taxRate === undefined) return 0;
  if (i.lineItems.some((l) => l.taxRate !== undefined && !D(l.taxRate).eq(i.taxRate!))) return 0;
  const net = D(i.subtotal).minus(D(i.discounts));
  const gaps = [net, net.plus(D(i.fees))].map((base) => toCents(i.taxAmount) - toCents(base.times(D(i.taxRate)).div(100).toFixed(2)));
  const gap = Math.abs(gaps[0]) < Math.abs(gaps[1]) ? gaps[0] : gaps[1];
  return Math.abs(gap) > 2 ? gap : 0;
}

export function buildNetwork(invoices: Invoice[], medical: Record<string, MedicalBill> = {}): Network {
  const nodes = new Map<string, Omit<Node, "centrality">>();
  const adj = new Map<string, Map<string, number>>();
  const node = (kind: NodeKind, key: string, label: string) => { const id = `${kind}:${key}`; if (!nodes.has(id)) nodes.set(id, { id, kind, label }); return id; };
  const link = (a: string, b: string) => { for (const [x, y] of [[a, b], [b, a]]) { const m = adj.get(x) ?? new Map<string, number>(); m.set(y, (m.get(y) ?? 0) + 1); adj.set(x, m); } };
  const groups = new Map<string, Leak & { seen: Set<string> }>();
  const group = (kind: Leak["kind"], key: string, label: string, i: Invoice, cents: number) => {
    const id = `${kind}|${i.currency}|${key}`;
    const g = groups.get(id) ?? { kind, label, currency: i.currency, vendors: [], invoiceIds: [], cents: 0, seen: new Set<string>() };
    const v = normalizeVendor(i.vendorName);
    if (!g.seen.has(v)) { g.seen.add(v); g.vendors.push(i.vendorName); }
    if (!g.invoiceIds.includes(i.id)) g.invoiceIds.push(i.id);
    g.cents += cents; groups.set(id, g);
  };
  for (const i of [...invoices].sort((a, b) => a.id.localeCompare(b.id))) {
    if (i.isCredit) continue;
    const v = node("vendor", normalizeVendor(i.vendorName), i.vendorName);
    for (const l of i.lineItems) {
      const key = normalizeDescription(l.description), c = node("code", key, l.description);
      link(v, c);
      if (l.kind === "fee" && toCents(l.total) > 0) group("shared_fee", key, l.description, i, toCents(l.total));
      if (l.taxRate !== undefined) link(c, node("tax", D(l.taxRate).toString(), `${D(l.taxRate).toString()}% tax`));
      for (const [name, rx] of RAILS) if (rx.test(l.description)) link(c, node("rail", name, name));
    }
    if (i.taxRate !== undefined) {
      const rate = D(i.taxRate).toString(), t = node("tax", rate, `${rate}% tax`);
      link(v, t);
      const gap = taxMismatchCents(i);
      if (gap) group("tax_mismatch", `${rate}|${Math.sign(gap)}`, `Tax ${gap > 0 ? "above" : "below"} the stated ${rate}%`, i, Math.abs(gap));
    }
    for (const e of medical[i.id]?.eobLines ?? []) { const k = normalizeDescription(e.code || e.label); link(v, node("eob", k, e.code || e.label)); }
  }
  // Weighted PageRank by power iteration (fixed 40 rounds, so it is deterministic).
  const ids = [...nodes.keys()].sort(), n = ids.length;
  let rank = new Map(ids.map((id) => [id, 1 / n]));
  const out = new Map(ids.map((id) => [id, [...(adj.get(id)?.values() ?? [])].reduce((a, b) => a + b, 0)]));
  for (let it = 0; it < 40; it++) {
    const dangling = ids.reduce((a, id) => a + (out.get(id) ? 0 : rank.get(id)!), 0);
    const next = new Map(ids.map((id) => [id, (0.15 + 0.85 * dangling) / n]));
    for (const id of ids) for (const [to, w] of adj.get(id) ?? []) next.set(to, next.get(to)! + (0.85 * rank.get(id)! * w) / out.get(id)!);
    rank = next;
  }
  const leaks = [...groups.values()]
    .filter((g) => (g.kind === "shared_fee" ? g.vendors.length >= 2 : g.invoiceIds.length >= 2))
    .map((g): Leak => ({ kind: g.kind, label: g.label, currency: g.currency, vendors: g.vendors, invoiceIds: g.invoiceIds, cents: g.cents }))
    .sort((a, b) => b.vendors.length - a.vendors.length || b.cents - a.cents || a.label.localeCompare(b.label));
  return {
    nodes: ids.map((id) => ({ ...nodes.get(id)!, centrality: rank.get(id)! })).sort((a, b) => b.centrality - a.centrality || a.id.localeCompare(b.id)),
    edges: [...adj.values()].reduce((a, m) => a + m.size, 0) / 2,
    leaks,
  };
}
