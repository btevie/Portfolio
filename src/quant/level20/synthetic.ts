/**
 * Level 20, test-only: seeded bills with one planted anomaly each, matched clean controls, and clean seasonal controls.
 * Nothing in the app imports this. Same seed, same case.
 */
import { ctx, invoice, line, vendor } from "../../lib/audit/eval/fixtures";
import type { AuditContext } from "../../lib/audit/types";
import { rng } from "../../lib/quant/stats-core";
import type { Invoice, InvoiceLineItem } from "../../lib/types";

export const ANOMALIES = ["cycle_28_day", "fee_creep", "split_charge", "merchant_alias", "composition_shift"] as const;
export type Anomaly = (typeof ANOMALIES)[number];
export interface Case {
  id: string; kind: Anomaly | "seasonal"; planted: boolean;
  /** The newest bill, and everything on file including it. */
  target: Invoice; all: Invoice[]; context: AuditContext;
  /** Approval limit the person would have typed in; only the split cases use one. */
  limit: number;
}

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const money = (v: number) => v.toFixed(2);

function bill(name: string, at: number, lines: InvoiceLineItem[], n: number): Invoice {
  const vendorId = name.toLowerCase();
  return invoice({ vendorId, vendorName: name, date: iso(at), dueDate: iso(at + 27 * DAY), createdAt: n + 1, number: `${vendorId.slice(0, 3)}-${1000 + n}`, lines });
}

/** Monthly dates: the same day of each month, so gaps run from 28 to 31 days. */
const month = (k: number, day: number) => Date.UTC(2025, k, day);

function finish(id: string, kind: Case["kind"], planted: boolean, bills: Invoice[], limit = 0): Case {
  const target = bills[bills.length - 1];
  const context = ctx(bills.slice(0, -1), { ...vendor, id: target.vendorId, name: target.vendorName }, iso(Date.parse(target.date) + 3 * DAY));
  return { id, kind, planted, target, all: bills, context, limit };
}

export function makeCase(seed: number, kind: Case["kind"], planted: boolean): Case {
  const r = rng(seed * 7919 + [...ANOMALIES, "seasonal"].indexOf(kind) * 104729 + (planted ? 31 : 17));
  const id = `${kind}-${planted ? "planted" : "clean"}-${seed}`;
  const base = 60 + r() * 340, day = 1 + Math.floor(r() * 20);
  const jitter = () => 1 + (r() - 0.5) * 0.02;
  const plan = (v: number) => [line("Monthly plan", "1", money(v))];

  if (kind === "seasonal") {
    // Energy-like: a winter peak of 15 to 35%, two years of bills, judged at any point of the year.
    const swing = 0.15 + r() * 0.2, count = 14 + Math.floor(r() * 12);
    return finish(id, kind, false, Array.from({ length: count }, (_, k) => bill("Seasonal Energy", month(k, day), [line("Energy supply", "1", money(base * (1 + swing * Math.cos((2 * Math.PI * k) / 12)) * jitter()))], k)));
  }

  if (kind === "cycle_28_day") {
    // Six monthly bills, then six more: planted ones come every 28 days at the same price.
    const head = Array.from({ length: 6 }, (_, k) => month(k, day));
    const tail = Array.from({ length: 6 }, (_, k) => (planted ? head[5] + (k + 1) * 28 * DAY : month(6 + k, day)));
    return finish(id, kind, planted, [...head, ...tail].map((t, k) => bill("Fitness Club", t, plan(base), k)));
  }

  if (kind === "fee_creep") {
    const step = 0.008 + r() * 0.017; // 0.8 to 2.5% a month, each too small to stand out
    return finish(id, kind, planted, Array.from({ length: 14 }, (_, k) => bill("Cloud Host", month(k, day), plan(base * (planted && k >= 6 ? 1 + step * (k - 5) : 1) * (1 + (r() - 0.5) * 0.008)), k)));
  }

  if (kind === "split_charge") {
    const limit = Math.ceil(base / 50) * 50 + 100;
    // The limit is on what is paid, so shares of it are of the total with 21% tax.
    const of = (share: number) => plan((limit * share) / 1.21);
    const usual = Array.from({ length: 6 }, (_, k) => bill("Office Supplier", month(k, day), of(0.58 + r() * 0.04), k));
    const part = () => of(0.55 + r() * 0.35);
    const first = month(6, day);
    // Planted: two bills under the limit, days apart, together over it. Clean: the usual month.
    const last = planted ? [bill("Office Supplier", first, part(), 6), bill("Office Supplier", first + (1 + Math.floor(r() * 5)) * DAY, part(), 7)] : [bill("Office Supplier", first, of(0.58 + r() * 0.04), 6)];
    return finish(id, kind, planted, [...usual, ...last], limit);
  }

  if (kind === "merchant_alias") {
    const names = ["PAYPAL *STREAMBOX", "Streambox B.V.", "SQ *Streambox", "STREAMBOX.COM"], alias = names[seed % names.length];
    const usual = Array.from({ length: 6 }, (_, k) => bill("Streambox", month(k, day), plan(base), k));
    const last = usual[5], gap = (1 + Math.floor(r() * 3)) * DAY;
    // Planted: the same charge again under another name. Clean: a different merchant with the same amount, or next month's bill under the alias.
    const extra = planted
      ? bill(alias, Date.parse(last.date) + gap, plan(base), 6)
      : seed % 2 ? bill("Riverbank Insurance", Date.parse(last.date) + gap, [line("Home cover", "1", money(base))], 6) : bill(alias, month(6, day), plan(base), 6);
    return finish(id, kind, planted, [...usual, extra]);
  }

  // composition_shift: the total holds while money moves from the plan to the add-on.
  const share = 0.75 + r() * 0.1, moved = 0.25 + r() * 0.25;
  return finish(id, kind, planted, Array.from({ length: 9 }, (_, k) => {
    const s = share - (planted && k === 8 ? moved : 0) + (r() - 0.5) * 0.03;
    return bill("Telecom Co", month(k, day), [line("Network plan", "1", money(base * s)), line("Managed service", "1", money(base * (1 - s)))], k);
  }));
}

export function makeSuite(perClass = 40): Case[] {
  const seeds = Array.from({ length: perClass }, (_, i) => i + 1);
  return [...ANOMALIES.flatMap((k) => [true, false].flatMap((p) => seeds.map((s) => makeCase(s, k, p)))), ...seeds.map((s) => makeCase(s, "seasonal", false))];
}
