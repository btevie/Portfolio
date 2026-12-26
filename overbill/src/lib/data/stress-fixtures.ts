import type { AppState, Invoice, InvoiceLineItem } from "../types";
import { createSeedState } from "./seed";

/** Deterministic pseudo-random numbers (mulberry32): the same seed always gives the same data, so a failure can be replayed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const cents = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const line = (id: string, description: string, qty: number, price: number, kind: "item" | "fee" = "item"): InvoiceLineItem =>
  ({ id, description, quantity: String(qty), unitPrice: cents(price), total: cents(qty * price), kind, taxRate: "21" });

function bill(id: string, vendor: string, n: number, date: string, lines: InvoiceLineItem[], extra: Partial<Invoice> = {}): Invoice {
  const sub = lines.filter((l) => l.kind === "item").reduce((s, l) => s + Math.round(Number(l.total) * 100), 0);
  const fees = lines.filter((l) => l.kind === "fee").reduce((s, l) => s + Math.round(Number(l.total) * 100), 0);
  const tax = Math.round((sub + fees) * 0.21);
  return { id, vendorId: `sv-${vendor}`, vendorName: vendor, number: `S-${n}`, date, dueDate: date, currency: "EUR", lineItems: lines, subtotal: cents(sub / 100), discounts: "0.00", fees: cents(fees / 100), taxAmount: cents(tax / 100), taxRate: "21", total: cents((sub + fees + tax) / 100), paymentStatus: "unpaid", source: "upload", createdAt: n, ...extra };
}

/** `count` monthly bills across `vendors` vendors, each with `lines` lines. Prices drift slowly; every 17th bill has a clear price hike. */
export function stressInvoices(count: number, opts: { seed?: number; vendors?: number; lines?: number } = {}): Invoice[] {
  const rand = rng(opts.seed ?? 1), vendors = opts.vendors ?? 12, lines = opts.lines ?? 6;
  return Array.from({ length: count }, (_, n) => {
    const v = n % vendors, month = Math.floor(n / vendors), y = 2020 + Math.floor(month / 12), m = (month % 12) + 1;
    const hike = n % 17 === 16 ? 1.4 : 1;
    const ls = Array.from({ length: lines }, (_, k) => line(`s${n}-${k}`, `Service ${k}`, 1 + (k % 3), (20 + v * 3 + k * 7) * (1 + month * 0.002) * hike + Math.floor(rand() * 3)));
    return bill(`st-${n}`, `Stress Vendor ${v}`, n, `${y}-${String(m).padStart(2, "0")}-05`, ls);
  });
}

/** Bills built to break a careless reader: odd scripts, huge and tiny amounts, zero and negative lines, junk dates, repeated numbers, hostile names. */
export function adversarialInvoices(): Invoice[] {
  const long = "x".repeat(5000);
  return [
    bill("adv-1", "مزود الخدمة ‏RTL‎", 1, "2026-01-05", [line("a1", "خدمة شهرية", 1, 10)]),
    bill("adv-2", "__proto__", 2, "2026-01-05", [line("a2", "constructor", 1, 10)]),
    bill("adv-3", "Zero & Negative", 3, "2026-01-05", [line("a3", "Zero", 0, 10), { ...line("a4", "Negative", 1, 10), total: "-10.00", unitPrice: "-10.00" }]),
    bill("adv-4", "Huge", 4, "2026-01-05", [line("a5", "Big", 1, 999999999999)]),
    bill("adv-5", "Tiny", 5, "2026-01-05", [{ ...line("a6", "Fraction", 1, 0), unitPrice: "0.000001", total: "0.00" }]),
    bill("adv-6", "Bad dates", 6, "2026-02-30", [line("a7", "Item", 1, 10)], { dueDate: "not a date" }),
    bill("adv-7", "Long text", 7, "2026-03-01", [line("a8", long, 1, 10)]),
    bill("adv-8", "Control\u0000Chars‮", 8, "2026-03-01", [line("a9", "Line\nbreak\t tab", 1, 10)]),
    bill("adv-9", "No lines", 9, "2026-03-01", []),
    bill("adv-10", "Repeat", 10, "2026-03-01", [line("a10", "Same", 1, 10), line("a11", "Same", 1, 10)], { number: "DUP" }),
    bill("adv-11", "Repeat", 10, "2026-03-02", [line("a12", "Same", 1, 10)], { number: "DUP" }),
    bill("adv-12", "Exponent", 12, "2026-03-01", [{ ...line("a13", "Sci", 1, 1), unitPrice: "1e309", total: "1e309" }]),
    bill("adv-13", "IBAN", 13, "2026-03-01", [line("a14", "Pay to NL91ABNA0417164301", 1, 10)]),
  ];
}

/** A workspace of `invoices` with no sample data in it, for tests. */
export function stateWith(invoices: Invoice[]): AppState {
  const seed = createSeedState();
  return { ...seed, vendors: [], invoices, recovery: [], credits: [], decisions: {}, decisionReasons: undefined, snoozes: undefined, medicalBills: undefined, triage: undefined };
}
