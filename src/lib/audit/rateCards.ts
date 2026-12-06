import { D, Decimal, formatMoney, str2 } from "./money";
import { normalizeVendor } from "./normalize";
import { matchKey } from "./domains/key";
import type { Invoice, VendorCategory } from "../types";

/**
 * A rate card holds only numbers about a kind of vendor: no names of yours, no amounts you paid, no invoice data.
 * The built-in ones are rules of thumb, not market data; yours replace them. They can be exported and imported as JSON.
 */
export interface RateCard {
  id: string;
  /** A vendor name (matched ignoring case and legal suffixes) or a category, so it works for vendors you add later. */
  vendor?: string;
  category?: VendorCategory;
  discountMinPct: string;
  discountMaxPct: string;
  /** Typical notice window in days. */
  noticeDays?: number;
  /** What a vendor often offers to keep a customer who is about to leave, in percent. */
  retentionPct?: string;
  disputeContact?: string;
  note?: string;
  source: "builtin" | "user";
}

export const BUILTIN_CARDS: RateCard[] = [
  { id: "b-telecom", category: "Telecom", discountMinPct: "10", discountMaxPct: "25", noticeDays: 30, retentionPct: "15", disputeContact: "Retention or cancellations team; ask for a written offer", note: "Retention offers are common right after you say you are leaving.", source: "builtin" },
  { id: "b-software", category: "Software", discountMinPct: "10", discountMaxPct: "20", noticeDays: 30, retentionPct: "10", disputeContact: "Billing support and your account manager", note: "Annual prepay and seat commitments usually unlock the larger end.", source: "builtin" },
  { id: "b-workspace", category: "Workspace", discountMinPct: "8", discountMaxPct: "20", noticeDays: 30, disputeContact: "Billing support", note: "Volume tiers: ask what the next tier costs.", source: "builtin" },
  { id: "b-cloud", category: "Cloud usage", discountMinPct: "5", discountMaxPct: "20", noticeDays: 30, disputeContact: "Account manager or billing support", note: "Committed-spend discounts need a forecast: use your own billed history.", source: "builtin" },
  { id: "b-infra", category: "Infrastructure", discountMinPct: "5", discountMaxPct: "15", noticeDays: 60, disputeContact: "Account manager", source: "builtin" },
  { id: "b-services", category: "Professional services", discountMinPct: "3", discountMaxPct: "10", noticeDays: 30, disputeContact: "The partner or engagement lead", note: "Fixed-scope pricing and prepaid hours help more than a lower rate.", source: "builtin" },
  { id: "b-other", category: "Other", discountMinPct: "3", discountMaxPct: "10", source: "builtin" },
];

const PII = /\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b|\b(?:\d[ -]?){13,19}\b/;
const pct = (v: unknown): v is string => typeof v === "string" && /^\d{1,2}(\.\d{1,2})?$/.test(v) && Number(v) <= 90;
const text = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length <= max && !/[<>]/.test(v) && !PII.test(v) ? v.trim() || undefined : undefined);
const CATS: VendorCategory[] = ["Medical", "Infrastructure", "Cloud usage", "Telecom", "Workspace", "Software", "Professional services", "Other"];

/** Reads a saved or imported list. Unknown fields are dropped and anything that looks like an IBAN or card number is refused, so a card can never carry personal data. */
export function parseCards(raw: string): { cards: RateCard[]; rejected: number } {
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return { cards: [], rejected: 0 }; }
  const list = Array.isArray(v) ? v : Array.isArray((v as { cards?: unknown })?.cards) ? (v as { cards: unknown[] }).cards : [];
  const cards: RateCard[] = []; let rejected = 0;
  for (const x of list.slice(0, 500) as Record<string, unknown>[]) {
    const vendor = text(x?.vendor, 80), category = CATS.find((c) => c === x?.category);
    const ok = x && typeof x === "object" && typeof x.id === "string" && x.id.length <= 60 && pct(x.discountMinPct) && pct(x.discountMaxPct) && Number(x.discountMinPct) <= Number(x.discountMaxPct) && (vendor || category)
      && (x.vendor === undefined || vendor) && (x.disputeContact === undefined || text(x.disputeContact, 160)) && (x.note === undefined || text(x.note, 240));
    if (!ok) { rejected++; continue; }
    cards.push({ id: x.id as string, vendor, category, discountMinPct: x.discountMinPct as string, discountMaxPct: x.discountMaxPct as string,
      ...(Number.isInteger(x.noticeDays) && (x.noticeDays as number) >= 0 && (x.noticeDays as number) <= 365 ? { noticeDays: x.noticeDays as number } : {}),
      ...(pct(x.retentionPct) ? { retentionPct: x.retentionPct } : {}), ...(text(x.disputeContact, 160) ? { disputeContact: text(x.disputeContact, 160) } : {}), ...(text(x.note, 240) ? { note: text(x.note, 240) } : {}), source: "user" });
  }
  return { cards, rejected };
}

export const exportCards = (cards: RateCard[]): string => JSON.stringify({ format: "overbill-rate-cards-1", cards: cards.filter((c) => c.source === "user").map(({ source: _s, ...c }) => { void _s; return c; }) }, null, 2);

/** The best card for a vendor: your card for that vendor name, then your category card, then the built-in category card. */
export function cardFor(vendorName: string, category: VendorCategory, user: RateCard[] = []): RateCard | null {
  const n = normalizeVendor(vendorName);
  const byName = (c: RateCard) => !!c.vendor && n.length > 0 && (normalizeVendor(c.vendor) === n);
  return user.find(byName) ?? user.find((c) => !c.vendor && c.category === category) ?? BUILTIN_CARDS.find((c) => c.category === category) ?? null;
}

export interface Benchmark {
  card: RateCard;
  /** Yearly saving range in cents, from the card's percentages and the person's own yearly spend. */
  savingsLowCents: number; savingsHighCents: number;
  /** Target price per unit range, as decimal strings, when a unit price is given. */
  targetUnitLow?: string; targetUnitHigh?: string;
}

const c2 = (d: Decimal) => d.times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();

export function benchmark(card: RateCard, yearlySpendCents: number, unitPrice?: string): Benchmark {
  const lo = D(card.discountMinPct), hi = D(card.discountMaxPct), spend = D(yearlySpendCents);
  const target = (p: Decimal) => str2(D(unitPrice).times(D(1).minus(p.div(100))));
  return { card, savingsLowCents: c2(spend.times(lo).div(100).div(100)), savingsHighCents: c2(spend.times(hi).div(100).div(100)), ...(unitPrice ? { targetUnitHigh: target(lo), targetUnitLow: target(hi) } : {}) };
}

/** Concrete lines for a push-back script. */
export function pushbackLines(b: Benchmark, currency: string): string[] {
  const m = (c: number) => formatMoney(str2(D(c).div(100)), currency);
  const lines = [`Target: ${b.card.discountMinPct}–${b.card.discountMaxPct}% off, which is ${m(b.savingsLowCents)}–${m(b.savingsHighCents)} a year on what you pay now.`];
  if (b.targetUnitLow && b.targetUnitHigh) lines.push(`Ask for ${formatMoney(b.targetUnitLow, currency)}–${formatMoney(b.targetUnitHigh, currency)} per unit instead of today's price.`);
  if (b.card.retentionPct) lines.push(`When you say you are leaving, a retention offer around ${b.card.retentionPct}% is common. Ask for it in writing.`);
  if (b.card.noticeDays !== undefined) lines.push(`Typical notice is ${b.card.noticeDays} days: start the conversation before then, not after.`);
  if (b.card.disputeContact) lines.push(`Go to: ${b.card.disputeContact}.`);
  return lines;
}

export interface OwnRate { description: string; bestUnit: string; bestDate: string; latestUnit: string; latestDate: string; /** Yearly saving if the best price you already paid came back, cents. */ yearlyCents: number }

/** Evidence from your own bills only: a line you used to pay less for. This needs no benchmark table and no one else's data. */
export function ownRateEvidence(invoices: Invoice[], vendorId: string): OwnRate[] {
  const mine = invoices.filter((i) => i.vendorId === vendorId && !i.isCredit && i.extraction !== "mock").sort((a, b) => a.date.localeCompare(b.date));
  if (mine.length < 2) return [];
  const cur = mine[mine.length - 1].currency, same = mine.filter((i) => i.currency === cur);
  const dates = same.map((i) => Date.parse(i.date)), span = (Math.max(...dates) - Math.min(...dates)) / 86_400_000;
  const perYear = same.length >= 2 && span >= 28 ? Math.max(1, Math.min(52, Math.round((365.25 * (same.length - 1)) / span))) : 12;
  const by = new Map<string, { description: string; pts: { unit: Decimal; date: string; qty: Decimal }[] }>();
  for (const i of same) for (const l of i.lineItems) {
    if (l.kind !== "item" || !D(l.unitPrice).gt(0)) continue;
    const k = matchKey(l.description);
    if (k.length < 4) continue;
    const e = by.get(k) ?? { description: l.description, pts: [] };
    e.pts.push({ unit: D(l.unitPrice), date: i.date, qty: D(l.quantity) }); by.set(k, e);
  }
  const out: OwnRate[] = [];
  for (const e of by.values()) {
    if (e.pts.length < 2) continue;
    const last = e.pts[e.pts.length - 1], best = e.pts.reduce((a, p) => (p.unit.lt(a.unit) ? p : a));
    if (!last.unit.gt(best.unit)) continue;
    out.push({ description: e.description, bestUnit: best.unit.toFixed(2), bestDate: best.date, latestUnit: last.unit.toFixed(2), latestDate: last.date, yearlyCents: c2(last.unit.minus(best.unit).times(last.qty).times(perYear)) });
  }
  return out.sort((a, b) => b.yearlyCents - a.yearlyCents).slice(0, 5);
}

export const ownRateLines = (rates: OwnRate[], currency: string): string[] =>
  rates.map((r) => `You paid ${formatMoney(r.bestUnit, currency)} for "${r.description}" on ${r.bestDate}; the latest bill (${r.latestDate}) charges ${formatMoney(r.latestUnit, currency)}. Ask for the earlier price back: ${formatMoney(str2(D(r.yearlyCents).div(100)), currency)} a year.`);
