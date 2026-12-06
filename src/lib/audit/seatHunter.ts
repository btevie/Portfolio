import { D, Decimal } from "./money";
import { DAY, parseISO } from "./normalize";
import { matchKey } from "./domains/key";
import type { Invoice } from "../types";

const SEAT = /\b(seats?|users?|licen[cs]es?|members?|agents?|editors?|gebruikers?|licenties|accounts?)\b/i;
const ACCOUNT = /\b(?:account|workspace|organi[sz]ation|org|tenant|customer|client|klant(?:nummer)?|subscription|abonnement)\s*(?:id|no\.?|number|nr\.?|#)?\s*[:#]?\s*([A-Z0-9][A-Z0-9_-]{3,})\b/i;

export interface SeatPoint { invoiceId: string; date: string; seats: number; unitCents: number; accounts: string[]; payment: string }
export interface SeatHistory { vendorId: string; vendorName: string; currency: string; points: SeatPoint[] }

const cents = (d: Decimal) => d.times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();

/** Payment method as printed on the bill (never the full number): method plus the last digits Overbill already keeps. */
const paymentOf = (i: Invoice) => [i.payDetails?.method, i.payDetails?.accountSuffix].filter(Boolean).join(":") || "unknown";

/** Seat or licence counts and account identifiers per vendor, oldest first, read from the bill's own lines and text. */
export function seatHistories(invoices: Invoice[]): SeatHistory[] {
  const byVendor = new Map<string, Invoice[]>();
  for (const i of invoices) if (!i.isCredit && i.extraction !== "mock") byVendor.set(i.vendorId, [...(byVendor.get(i.vendorId) ?? []), i]);
  const out: SeatHistory[] = [];
  for (const [vendorId, list] of byVendor) {
    const points: SeatPoint[] = [];
    for (const i of [...list].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt)) {
      const seatLines = i.lineItems.filter((l) => l.kind === "item" && SEAT.test(l.description) && D(l.quantity).gt(0) && Number.isInteger(D(l.quantity).toNumber()));
      if (!seatLines.length) continue;
      const seats = seatLines.reduce((a, l) => a + D(l.quantity).toNumber(), 0);
      const unit = seats > 0 ? cents(seatLines.reduce((a, l) => a.plus(D(l.total)), D(0)).div(seats)) : 0;
      const accounts = [...new Set([...i.lineItems.map((l) => l.description), i.number].map((t) => ACCOUNT.exec(t)?.[1]?.toUpperCase()).filter((x): x is string => !!x))];
      points.push({ invoiceId: i.id, date: i.date, seats, unitCents: unit, accounts, payment: paymentOf(i) });
    }
    if (points.length) out.push({ vendorId, vendorName: list[0].vendorName, currency: list[list.length - 1].currency, points });
  }
  return out;
}

export interface SeatFinding {
  id: string;
  code: "stagnant" | "ratchet" | "idle-seats" | "unit-creep" | "duplicate-account" | "duplicate-payment";
  severity: "low" | "medium" | "high";
  title: string;
  detail: string;
  /** Yearly waste in cents, only when it can be computed (needs the number of seats really in use, or two bills for one thing). */
  yearlyCents: number;
}

/** Bills per year from the median gap between bills a month or more apart (two bills close together are a duplicate, not a cadence). */
function billsPerYear(points: SeatPoint[]): number {
  const t = points.map((p) => parseISO(p.date)).filter((x): x is number => x !== null);
  const gaps = t.slice(1).map((x, k) => (x - t[k]) / DAY).filter((g) => g >= 20).sort((a, b) => a - b);
  if (!gaps.length) return 12;
  const med = gaps[gaps.length >> 1];
  return Math.max(1, Math.min(52, Math.round(365.25 / med)));
}

/**
 * Seat drift for one vendor.
 * - stagnant: the same seat count on 4+ bills in a row (nothing is ever reviewed)
 * - ratchet: seats went up at least twice and never came down
 * - idle-seats: billed seats above the number the person says are in use, priced at the latest unit price
 * - unit-creep: the price per seat rose while the count stayed the same
 * - duplicate-account / duplicate-payment: the same plan billed in the same window under two account ids or two payment methods
 */
export function seatFindings(h: SeatHistory, activeSeats?: number): SeatFinding[] {
  const p = h.points, out: SeatFinding[] = [];
  if (!p.length) return out;
  const last = p[p.length - 1], perYear = billsPerYear(p);
  const yearly = (seats: number, unit: number) => seats * unit * perYear;

  let run = 1;
  for (let k = p.length - 1; k > 0 && p[k - 1].seats === last.seats; k--) run++;
  if (run >= 4) out.push({ id: `${h.vendorId}-stagnant`, code: "stagnant", severity: "low", title: `${last.seats} seats on ${run} bills in a row`, detail: `The seat count has not changed since ${p[p.length - run].date}. Teams change: check who still uses each seat.`, yearlyCents: 0 });

  const ups = p.slice(1).filter((x, k) => x.seats > p[k].seats).length, downs = p.slice(1).filter((x, k) => x.seats < p[k].seats).length;
  if (ups >= 2 && downs === 0) out.push({ id: `${h.vendorId}-ratchet`, code: "ratchet", severity: "medium", title: `Seats only go up (${p[0].seats} → ${last.seats})`, detail: "Seats were added at least twice and never removed. Vendors rarely remove seats for you.", yearlyCents: 0 });

  if (activeSeats !== undefined && activeSeats >= 0 && activeSeats < last.seats) {
    const idle = last.seats - activeSeats;
    out.push({ id: `${h.vendorId}-idle`, code: "idle-seats", severity: "high", title: `${idle} paid seat${idle === 1 ? "" : "s"} not in use`, detail: `${last.seats} billed, ${activeSeats} in use, at ${(last.unitCents / 100).toFixed(2)} ${h.currency} each, ${perYear} bills a year.`, yearlyCents: yearly(idle, last.unitCents) });
  }

  const flat = p.filter((x) => x.seats === last.seats);
  if (flat.length >= 2 && flat[0].unitCents > 0 && last.unitCents > flat[0].unitCents) {
    const extra = (last.unitCents - flat[0].unitCents) * last.seats * perYear;
    out.push({ id: `${h.vendorId}-creep`, code: "unit-creep", severity: "medium", title: `Price per seat rose ${(((last.unitCents - flat[0].unitCents) / flat[0].unitCents) * 100).toFixed(1)}% with the same ${last.seats} seats`, detail: `${(flat[0].unitCents / 100).toFixed(2)} on ${flat[0].date} → ${(last.unitCents / 100).toFixed(2)} on ${last.date}.`, yearlyCents: extra });
  }

  // Same plan billed twice in one window.
  const window = 35 * DAY;
  const recent = p.filter((x) => { const t = parseISO(x.date), l = parseISO(last.date); return t !== null && l !== null && l - t <= window; });
  const accounts = new Set(recent.flatMap((x) => x.accounts)), pays = new Set(recent.map((x) => x.payment).filter((x) => x !== "unknown"));
  if (recent.length >= 2 && accounts.size >= 2) out.push({ id: `${h.vendorId}-dup-acct`, code: "duplicate-account", severity: "high", title: `Billed under ${accounts.size} account ids at once`, detail: `Account ids ${[...accounts].join(", ")} were all billed within ${Math.round(window / DAY)} days. If they are the same plan, one is a duplicate.`, yearlyCents: Math.min(...recent.map((x) => x.seats * x.unitCents)) * perYear });
  else if (recent.length >= 2 && pays.size >= 2) out.push({ id: `${h.vendorId}-dup-pay`, code: "duplicate-payment", severity: "medium", title: `Billed on ${pays.size} payment methods at once`, detail: `${recent.length} bills within ${Math.round(window / DAY)} days used different payment methods (${[...pays].join(", ")}). Check that it is not one subscription paid twice.`, yearlyCents: 0 });
  return out;
}

export interface DuplicateSub { vendorA: string; vendorB: string; description: string; dates: [string, string]; amountCents: number }

/** The same product billed by one vendor name twice in a month with different accounts or payment methods: caught per vendor above. This finds one product under two vendor records. */
export function duplicateAcrossVendors(invoices: Invoice[]): DuplicateSub[] {
  const seen = new Map<string, Invoice>();
  const out: DuplicateSub[] = [];
  for (const i of invoices) {
    if (i.isCredit || i.extraction === "mock") continue;
    for (const l of i.lineItems) {
      if (l.kind !== "item" || !D(l.total).gt(0)) continue;
      const k = `${matchKey(l.description)}|${l.total}|${i.date.slice(0, 7)}`;
      const prior = seen.get(k);
      if (prior && prior.vendorId !== i.vendorId && matchKey(l.description).length >= 6) out.push({ vendorA: prior.vendorName, vendorB: i.vendorName, description: l.description, dates: [prior.date, i.date], amountCents: cents(D(l.total)) });
      else if (!prior) seen.set(k, i);
    }
  }
  return out;
}
