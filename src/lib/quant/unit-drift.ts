import { netOf } from "../audit/history";
import { normalizeDescription, normalizeVendor, parseISO } from "../audit/normalize";
import type { Currency, Invoice } from "../types";

export interface UnitDrift {
  label: string; unit: string; kind: "shrink" | "rate_up";
  from: { number: string; invoiceId: string; units: number; rate: number; total: number };
  to: { number: string; invoiceId: string; units: number; rate: number; total: number };
  ratePct: number;
}

const SIZE = /(\d+(?:[.,]\d+)*)\s*(kwh|m3|gb|tb|kg|ml|hours?|hrs?|sessions?|seats?|users?|g|l)\b/i;
const CANON: Record<string, [string, number]> = { tb: ["gb", 1000], kg: ["g", 1000], l: ["ml", 1000], hr: ["hour", 1], hrs: ["hour", 1], hours: ["hour", 1], sessions: ["session", 1], seats: ["seat", 1], users: ["user", 1] };

/** "1,000" and "1.000,5" carry thousands separators; "0.125" and "2,5" are decimals. */
function quantity(s: string): number {
  const grouped = /^([1-9]\d{0,2})((?:([.,])\d{3})+)(?:(?!\3)[.,](\d+))?$/.exec(s);
  if (grouped) return Number(`${grouped[1]}${grouped[2].replace(/[.,]/g, "")}.${grouped[4] ?? "0"}`);
  return Number(s.replace(",", "."));
}

/** "Storage 1,000 GB" → size 1000 gb, with the size removed from the name so a smaller pack still matches. */
export function packSize(description: string): { name: string; size: number; unit: string } {
  const m = SIZE.exec(description);
  if (!m) return { name: normalizeDescription(description), size: 1, unit: "unit" };
  const n = quantity(m[1]);
  const raw = m[2].toLowerCase(), [unit, factor] = CANON[raw] ?? [raw, 1];
  if (!(n > 0)) return { name: normalizeDescription(description), size: 1, unit: "unit" };
  return { name: normalizeDescription(description.replace(m[0], " ")), size: n * factor, unit };
}

/** Lines whose price per unit rose between the first and latest bill. "shrink": you pay about the same or less, for fewer units. */
export function unitDrift(invoices: Invoice[], vendorName: string, currency: Currency, minPct = 5): UnitDrift[] {
  const key = normalizeVendor(vendorName);
  const list = invoices
    .filter((i) => !i.isCredit && !i.voided && i.extraction !== "mock" && i.currency === currency && normalizeVendor(i.vendorName) === key && parseISO(i.date) !== null && netOf(i).gt(0))
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  const series = new Map<string, { label: string; unit: string; points: UnitDrift["from"][] }>();
  for (const i of list) {
    const onBill = new Map<string, { label: string; unit: string; units: number; total: number }>();
    for (const l of i.lineItems) {
      if (l.kind !== "item") continue;
      const p = packSize(l.description), units = Number(l.quantity) * p.size, total = Number(l.total);
      if (!(units > 0) || !(total > 0)) continue;
      const k = `${p.name}|${p.unit}`, old = onBill.get(k);
      onBill.set(k, { label: l.description, unit: p.unit, units: (old?.units ?? 0) + units, total: (old?.total ?? 0) + total });
    }
    for (const [k, v] of onBill) {
      const s = series.get(k) ?? { label: v.label, unit: v.unit, points: [] };
      s.label = v.label;
      s.points.push({ number: i.number, invoiceId: i.id, units: v.units, rate: v.total / v.units, total: v.total });
      series.set(k, s);
    }
  }
  const out: UnitDrift[] = [];
  for (const s of series.values()) {
    if (s.points.length < 2) continue;
    const from = s.points[0], to = s.points[s.points.length - 1];
    const ratePct = ((to.rate - from.rate) / from.rate) * 100;
    if (ratePct < minPct) continue;
    out.push({ label: s.label, unit: s.unit, from, to, ratePct, kind: to.units < from.units && to.total >= from.total * 0.95 && to.total <= from.total * 1.05 ? "shrink" : "rate_up" });
  }
  return out.sort((a, b) => b.ratePct - a.ratePct);
}
