/** Pure rules for partial payment, pinned exchange rates and hand corrections. */
import { D, isValidDecimal } from "./audit/money";
import { normalizeInvoiceNumber, normalizeVendor, parseISO } from "./audit/normalize";
import { isCurrency } from "./currencies";
import type { FxPin, Invoice, ISODate } from "./types";

/** What is still to pay on an unpaid bill. */
export const balanceDue = (i: Pick<Invoice, "total" | "paidAmount">): string => (i.paidAmount ? D(i.total).minus(D(i.paidAmount)).toFixed(2) : i.total);

export function validatePartial(i: Invoice, amount: string): string | null {
  if (i.isCredit) return "A credit note is not something you pay.";
  if (i.paymentStatus === "paid") return "This bill is already marked paid.";
  if (!isValidDecimal(amount) || D(amount).lte(0)) return "Enter the amount you paid, above zero.";
  if (D(amount).gte(D(i.total))) return "That covers the whole bill. Mark it paid instead.";
  return null;
}

export function validateFx(i: Invoice, pin: FxPin): string | null {
  if (!isCurrency(pin.to) || pin.to === i.currency) return "Choose a currency different from the bill's.";
  if (!isValidDecimal(pin.rate) || D(pin.rate).lte(0)) return "Enter a rate above zero.";
  if (parseISO(pin.date) === null) return "Enter the date of that rate.";
  return null;
}
export const converted = (amount: string, pin: FxPin) => D(amount).times(D(pin.rate)).toFixed(2);

export type EditableField = "vendorName" | "number" | "date" | "dueDate" | "taxAmount" | "total" | `line:${string}:unitPrice` | `line:${string}:total`;

export function readField(i: Invoice, field: string): string | null {
  const m = /^line:(.+):(unitPrice|total)$/.exec(field);
  if (m) return i.lineItems.find((l) => l.id === m[1])?.[m[2] as "unitPrice" | "total"] ?? null;
  return ["vendorName", "number", "date", "dueDate", "taxAmount", "total"].includes(field) ? String(i[field as "total"]) : null;
}

function writeField(i: Invoice, field: string, value: string): Invoice {
  const m = /^line:(.+):(unitPrice|total)$/.exec(field);
  if (m) return { ...i, lineItems: i.lineItems.map((l) => (l.id === m[1] ? { ...l, [m[2]]: value } : l)) };
  return { ...i, [field]: value };
}

export function validateEdit(i: Invoice, field: string, value: string): string | null {
  if (readField(i, field) === null) return "That field cannot be edited.";
  const v = value.trim();
  if (field === "vendorName") return v && v.length <= 200 ? null : "Enter the vendor's name.";
  if (field === "number") return v.length <= 100 ? null : "Keep the number under 100 characters.";
  if (field === "date" || field === "dueDate") return parseISO(v) !== null ? null : "Enter a valid date.";
  if (!isValidDecimal(v) || v.startsWith("-")) return "Enter an amount, zero or more.";
  if (field === "total" && i.paidAmount && D(v).lte(D(i.paidAmount))) return `You recorded a part payment of ${i.paidAmount}. Remove it or mark the bill paid before lowering the total that far.`;
  return null;
}

/** Applies one correction and remembers what the reader had originally. Setting the original value back removes the marker. */
export function applyEdit(i: Invoice, field: string, value: string, at: ISODate): Invoice {
  const v = value.trim(), before = readField(i, field);
  if (before === null || before === v) return i;
  const original = i.edits?.[field]?.from ?? before;
  const { [field]: _old, ...others } = i.edits ?? {}; void _old;
  const edits = v === original ? others : { ...others, [field]: { from: original, to: v, at } };
  const next = writeField(i, field, v);
  // A part payment that now covers the whole bill means it is paid. (A part payment may never equal or exceed the total.)
  if (next.paidAmount && D(next.paidAmount).gte(D(next.total))) { delete next.paidAmount; next.paymentStatus = "paid"; }
  if (Object.keys(edits).length) return { ...next, edits };
  const { edits: _e, ...rest } = next; void _e;
  return rest;
}

/** An earlier read of the same bill (same vendor and number) that holds hand corrections or payment details. */
export function earlierRead(inv: Invoice, all: Invoice[]): Invoice | undefined {
  const n = normalizeInvoiceNumber(inv.number);
  if (!n) return undefined;
  return all.filter((o) => o.id !== inv.id && o.createdAt < inv.createdAt && o.currency === inv.currency && (o.edits || o.fx || o.paidAmount)
    && normalizeInvoiceNumber(o.number) === n && normalizeVendor(o.vendorName) === normalizeVendor(inv.vendorName)).sort((a, b) => b.createdAt - a.createdAt)[0];
}

/** Carries the person's corrections from an earlier read onto a newer one. Lines are matched by description. */
export function carryEdits(older: Invoice, newer: Invoice): Invoice {
  let out = newer;
  for (const [field, e] of Object.entries(older.edits ?? {})) {
    const m = /^line:(.+):(unitPrice|total)$/.exec(field);
    let target = field;
    if (m) {
      const was = older.lineItems.find((l) => l.id === m[1]);
      if (!was) continue;
      const same = (l: Invoice["lineItems"][number]) => l.description.trim().toLowerCase() === was.description.trim().toLowerCase();
      const then = older.lineItems.filter(same), now = newer.lineItems.filter(same);
      if (then.length !== now.length) continue; // repeated lines pair by position, and only when both reads have as many
      target = `line:${now[then.indexOf(was)].id}:${m[2]}`;
    }
    out = applyEdit(out, target, e.to, e.at);
  }
  const paid = older.paidAmount && D(older.paidAmount).lt(D(out.total)) ? older.paidAmount : undefined;
  if (older.edits?.vendorName && out.vendorName === older.vendorName) out = { ...out, vendorId: older.vendorId };
  return { ...out, ...(older.fx ? { fx: older.fx } : {}), ...(paid ? { paidAmount: paid } : older.paidAmount ? { paymentStatus: "paid" as const } : {}) };
}
