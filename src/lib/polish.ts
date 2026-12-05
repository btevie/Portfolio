/** Pure rules behind snoozing, the receipt preview, the cost bar, quick chips, the before/after view, paste detection and the savings report. */
import { D, Decimal, formatMoney } from "./audit/money";
import { parseISO } from "./audit/normalize";
import { caseFigures } from "./recovery";
import type { Invoice, ISODate, RecoveryRecord } from "./types";

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (d: ISODate, n: number) => iso(Date.parse(`${d}T00:00:00Z`) + n * DAY);

/* ---------- Snooze ---------- */

/** Only bills and dispute cases can be snoozed. Dates the person entered for a medical bill never can. */
export const SNOOZE_KEY = /^(inv|case):[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/;

/** An item is hidden up to, and not including, the date it is snoozed until. */
export const isSnoozed = (snoozes: Record<string, ISODate> | undefined, id: string, today: ISODate) => (snoozes?.[id] ?? "") > today;

export function snoozeOptions(today: ISODate, dueDate?: ISODate): { label: string; until: ISODate }[] {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  const out = [
    { label: "Tomorrow", until: addDays(today, 1) },
    { label: "Next Monday", until: addDays(today, ((8 - weekday) % 7) || 7) },
  ];
  if (dueDate && parseISO(dueDate) !== null) {
    const before = addDays(dueDate, -1);
    if (before > today) out.push({ label: "Before due date", until: before }); // never offered when it would already have passed
  }
  return out;
}

export function validateSnooze(until: string, today: ISODate): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until) || parseISO(until) === null) return "Choose a date.";
  if (until <= today) return "Choose a date after today.";
  if (until > addDays(today, 366)) return "Choose a date within a year.";
  return null;
}

/* ---------- Receipt preview ---------- */

export type Stamp = "OVERCHARGE FLAGGED" | "DISPUTED" | "SETTLED" | "PAID";

export function billStamps(inv: Invoice, cases: RecoveryRecord[], openAtRisk: Decimal): Stamp[] {
  const mine = cases.filter((c) => c.invoiceId === inv.id && c.status !== "dismissed");
  const out: Stamp[] = [];
  if (mine.some((c) => c.status !== "recovered" && c.status !== "flagged")) out.push("DISPUTED");
  else if (mine.length > 0 && mine.every((c) => c.status === "recovered")) out.push("SETTLED");
  if (out.length === 0 && openAtRisk.gt(0)) out.push("OVERCHARGE FLAGGED");
  if (inv.paymentStatus === "paid") out.push("PAID");
  return out;
}

/** A plain-text rendering of the saved figures. The original file is never stored, so this is not a copy of it. */
export function receiptText(inv: Invoice): string {
  const m = (v: string) => formatMoney(v, inv.currency);
  return [
    inv.vendorName,
    `Invoice ${inv.number || "(no number)"}`,
    `Dated ${inv.date}, due ${inv.dueDate}`,
    "",
    ...inv.lineItems.map((l) => `${l.description} | ${l.quantity} x ${m(l.unitPrice)} | ${m(l.total)}`),
    "",
    `Subtotal ${m(inv.subtotal)}`,
    ...(D(inv.discounts).gt(0) ? [`Discounts -${m(inv.discounts)}`] : []),
    ...(D(inv.fees).gt(0) ? [`Fees ${m(inv.fees)}`] : []),
    `Tax ${m(inv.taxAmount)}`,
    `Total ${m(inv.total)}`,
  ].join("\n");
}

/* ---------- Where did the money go ---------- */

export interface Part { key: "base" | "fees" | "tax" | "disputed" | "paid" | "rest"; label: string; amount: Decimal }
export interface Breakdown {
  total: Decimal;
  /** What the bill is made of. */
  cost: Part[];
  /** Where it stands: held back as possibly wrong, already paid, and the remainder. */
  standing: Part[];
  /** False when the stated parts do not add up to the stated total, so the bar shows proportions of the parts. */
  adds: boolean;
}

const part = (key: Part["key"], label: string, amount: Decimal): Part => ({ key, label, amount: Decimal.max(amount, 0) });

/** Bills in one currency only. `atRisk` gives the open possible overcharge per bill. */
export function breakdown(bills: Invoice[], atRisk: (i: Invoice) => Decimal): Breakdown {
  let base = D(0), fees = D(0), tax = D(0), total = D(0), disputed = D(0), paid = D(0);
  for (const i of bills) {
    base = base.plus(Decimal.max(D(i.subtotal).minus(D(i.discounts)), 0));
    fees = fees.plus(D(i.fees));
    tax = tax.plus(D(i.taxAmount));
    total = total.plus(D(i.total));
    const gave = i.paymentStatus === "paid" ? D(i.total) : Decimal.min(D(i.paidAmount ?? "0"), D(i.total));
    paid = paid.plus(gave);
    disputed = disputed.plus(Decimal.min(atRisk(i), D(i.total).minus(gave))); // money already paid is counted as paid, once
  }
  return {
    total,
    cost: [part("base", "Base service", base), part("fees", "Add-ons and fees", fees), part("tax", "Tax", tax)],
    standing: [part("disputed", "Possibly overcharged", disputed), part("paid", "Paid", paid), part("rest", "Still to pay", total.minus(disputed).minus(paid))],
    adds: base.plus(fees).plus(tax).minus(total).abs().lte("0.02"),
  };
}

/* ---------- Quick filter chips ---------- */

export const CHIPS = [
  { id: "overdue", label: "Overdue" },
  { id: "medical", label: "Medical" },
  { id: "overcharge", label: "Has overcharge" },
  { id: "awaiting", label: "Awaiting reply" },
  { id: "unencrypted", label: "Unencrypted" },
  { id: "over50", label: "> €50" },
] as const;
export type ChipId = (typeof CHIPS)[number]["id"];
export interface ChipFacts { invoice: Invoice; overdue: boolean; atRisk: Decimal; awaiting: boolean; encrypted: boolean }

export const parseChips = (raw: string | null): ChipId[] => CHIPS.map((c) => c.id).filter((id) => (raw ?? "").split(",").includes(id));

const TEST: Record<ChipId, (f: ChipFacts) => boolean> = {
  overdue: (f) => f.overdue,
  medical: (f) => Boolean(f.invoice.medical),
  overcharge: (f) => f.atRisk.gt(0),
  awaiting: (f) => f.awaiting,
  unencrypted: (f) => !f.encrypted,
  over50: (f) => f.invoice.currency === "EUR" && D(f.invoice.total).gt(50), // never converted from other currencies
};

/** Chips combine with AND. Credit notes are not bills to pay, so any active chip leaves them out. */
export const matchesChips = (f: ChipFacts, active: readonly ChipId[]) => active.length === 0 || (!f.invoice.isCredit && active.every((id) => TEST[id](f)));

/** For each chip: how many rows would show with it switched on alongside the others already active. */
export function chipCounts(rows: ChipFacts[], active: readonly ChipId[]): Record<ChipId, number> {
  return Object.fromEntries(CHIPS.map(({ id }) => [id, rows.filter((r) => matchesChips(r, active.includes(id) ? active : [...active, id])).length])) as Record<ChipId, number>;
}

/* ---------- Before and after ---------- */

export interface DiffRow { label: string; before: string; after: string; money: boolean }

const FIELD: Record<string, string> = { vendorName: "Vendor", number: "Invoice number", date: "Invoice date", dueDate: "Due date", taxAmount: "Tax", total: "Total" };

/** Hand corrections: what was first read against what the bill says now. */
export function correctionDiff(inv: Invoice): DiffRow[] {
  return Object.entries(inv.edits ?? {}).map(([field, e]) => {
    const line = /^line:(.+):(unitPrice|total)$/.exec(field);
    const name = line ? `${inv.lineItems.find((l) => l.id === line[1])?.description ?? "Removed line"}, ${line[2] === "total" ? "line total" : "unit price"}` : FIELD[field] ?? field;
    return { label: name, before: e.from, after: e.to, money: Boolean(line) || field === "total" || field === "taxAmount" };
  });
}

/** Money that has actually come back on this bill's cases, as the person recorded it. Promises are not counted. */
export function settlement(inv: Invoice, cases: RecoveryRecord[]): { original: Decimal; returned: Decimal; adjusted: Decimal } | null {
  const returned = cases.filter((c) => c.invoiceId === inv.id && c.currency === inv.currency && c.status !== "dismissed")
    .reduce((a, c) => a.plus(caseFigures(c).resolved), D(0));
  if (returned.lte(0)) return null;
  const original = D(inv.total);
  return { original, returned, adjusted: Decimal.max(original.minus(returned), 0) };
}

/* ---------- Paste and drop detection ---------- */

export type PasteKind = "bill" | "csv" | "eob";
export const PASTE_LABEL: Record<PasteKind, string> = { bill: "This looks like a bill", csv: "These look like CSV rows", eob: "This looks like an insurer statement" };

const MONEY = /(?:[€$£]\s?\d|\b(?:EUR|USD|GBP)\s?\d|\d[.,]\d{2}\b)/;

/** Deliberately cautious: an ordinary sentence, a link or a single number is not offered for checking. */
export function detectPaste(raw: string): PasteKind | null {
  const text = raw.slice(0, 20_000).trim();
  if (text.length < 20 || !MONEY.test(text)) return null;
  if (/explanation of benefits|\beob\b|patient responsibility|eigen risico|amount (?:you may )?owe[sd]?\b|plan paid|allowed amount/i.test(text)) return "eob";
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length >= 2) {
    for (const sep of [",", ";", "\t"]) {
      const cells = lines[0].split(sep).length;
      if (cells >= 3 && /amount|total|price|date|description|bedrag|datum/i.test(lines[0]) && lines.slice(1, 5).every((l) => l.split(sep).length >= cells)) return "csv";
    }
  }
  const signals = [/\binvoice\b|\bfactuur\b|\breceipt\b|\bbill\b/i, /\b(?:sub)?total\b|\btotaal\b|amount due|te betalen/i, /\bdue\b|\bdate\b|vervaldatum|\bdatum\b/i, /\btax\b|\bvat\b|\bbtw\b/i];
  return signals.filter((r) => r.test(text)).length >= 2 ? "bill" : null;
}

/* ---------- Savings report ---------- */

export interface Win { vendor: string; check: string; amount: string; currency: string }
export interface WinsInput { currency: string; caught: string; recovered: string; bills: number; wins: Win[]; sample: boolean }

/** Plain text, safe to paste elsewhere: check names and amounts only. No bill numbers, line descriptions or notes. */
export function winsReport(r: WinsInput, hideVendors: boolean): { text: string; wins: Win[] } {
  const names = new Map<string, string>();
  const wins = r.wins.map((w) => {
    if (!hideVendors) return w;
    if (!names.has(w.vendor)) names.set(w.vendor, `Vendor ${String.fromCharCode(65 + (names.size % 26))}`);
    return { ...w, vendor: names.get(w.vendor)! };
  });
  const text = [
    `Overbill savings report${r.sample ? " (SAMPLE DATA)" : ""}`,
    `Possible overcharges caught: ${formatMoney(r.caught, r.currency)} (not all confirmed)`,
    `Recorded as recovered: ${formatMoney(r.recovered, r.currency)}`,
    `Bills checked: ${r.bills}`,
    ...(wins.length ? ["", "Top catches:", ...wins.map((w, i) => `${i + 1}. ${w.check}, ${w.vendor}: ${formatMoney(w.amount, w.currency)}`)] : []),
  ].join("\n");
  return { text, wins };
}
