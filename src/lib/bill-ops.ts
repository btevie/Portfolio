/** Pure rules for partial payment, pinned exchange rates and hand corrections. */
import { D, isValidDecimal } from "./audit/money";
import { normalizeInvoiceNumber, normalizeVendor, parseISO } from "./audit/normalize";
import { isCurrency } from "./currencies";
import type { FxCharged, FxPin, Invoice, ISODate } from "./types";

/** What is still to pay on an unpaid bill. */
export const balanceDue = (i: Pick<Invoice, "total" | "paidAmount">): string => {
  if (!i.paidAmount) return i.total;
  const left = D(i.total).minus(D(i.paidAmount));
  return left.toFixed(Math.max(2, left.decimalPlaces())); // never drop a third decimal (KWD, BHD)
};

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
  if (pin.nowRate !== undefined && (!isValidDecimal(pin.nowRate) || D(pin.nowRate).lte(0))) return "Enter the current rate above zero, or leave it empty.";
  if (pin.nowDate !== undefined && parseISO(pin.nowDate) === null) return "Enter the date of the current rate.";
  if (pin.nowRate !== undefined && pin.nowDate === undefined) return "Enter the date of the current rate.";
  if (pin.settledRate !== undefined && (!isValidDecimal(pin.settledRate) || D(pin.settledRate).lte(0))) return "Enter the settlement rate above zero, or leave it empty.";
  if (pin.settledRate !== undefined && (pin.settledDate === undefined || parseISO(pin.settledDate) === null)) return "Enter the day the payment settled.";
  if (pin.settledDate !== undefined && pin.settledDate < pin.date) return "The settlement day cannot be before the capture day.";
  return null;
}
export function validateFxCharged(i: Invoice, c: FxCharged): string | null {
  if (!isCurrency(c.from) || c.from === i.currency) return "Choose the vendor's price currency, which must differ from the bill's.";
  if (!isValidDecimal(c.amount) || D(c.amount).lte(0)) return "Enter the vendor's price above zero.";
  if (!isValidDecimal(c.rate) || D(c.rate).lte(0)) return "Enter the rate the vendor used, above zero.";
  if (c.refRate !== undefined && (!isValidDecimal(c.refRate) || D(c.refRate).lte(0))) return "Enter the reference rate above zero, or leave it empty.";
  if (c.refDate !== undefined && parseISO(c.refDate) === null) return "Enter the date of the reference rate.";
  return null;
}
export const converted = (amount: string, pin: FxPin) => D(amount).times(D(pin.rate)).toFixed(2);

export type EditableField = "currency" | "vendorName" | "number" | "date" | "dueDate" | "taxAmount" | "total" | "subtotal" | "discounts" | "fees" | "taxRate" | `line:${string}:${"unitPrice" | "total" | "quantity" | "taxRate"}`;

export function readField(i: Invoice, field: string): string | null {
  const m = /^line:(.+):(unitPrice|total|quantity|taxRate)$/.exec(field);
  if (m) return i.lineItems.find((l) => l.id === m[1])?.[m[2] as "unitPrice" | "total" | "quantity" | "taxRate"] ?? null;
  return ["currency", "vendorName", "number", "date", "dueDate", "taxAmount", "total", "subtotal", "discounts", "fees", "taxRate"].includes(field) ? String(i[field as "total"] ?? "") : null;
}

function writeField(i: Invoice, field: string, value: string): Invoice {
  const m = /^line:(.+):(unitPrice|total|quantity|taxRate)$/.exec(field);
  if (m) return { ...i, lineItems: i.lineItems.map((l) => (l.id === m[1] ? { ...l, [m[2]]: value } : l)) };
  return { ...i, [field]: value };
}

export function validateEdit(i: Invoice, field: string, value: string): string | null {
  if (readField(i, field) === null) return "That field cannot be edited.";
  const v = value.trim();
  if (field === "currency") {
    const c = v.toUpperCase();
    if (!isCurrency(c)) return "Choose a currency from the list.";
    if (i.fx && i.fx.to === c) return "A pinned exchange rate converts into that currency. Remove the pin first.";
    if (i.fxCharged && i.fxCharged.from === c) return "The vendor's price in another currency is recorded in that currency. Remove it first.";
    return null;
  }
  if (field === "vendorName") return v && v.length <= 200 ? null : "Enter the vendor's name.";
  if (field === "number") return v.length <= 100 ? null : "Keep the number under 100 characters.";
  if (field === "date" || field === "dueDate") return parseISO(v) !== null ? null : "Enter a valid date.";
  if (!isValidDecimal(v) || v.startsWith("-")) return "Enter an amount, zero or more.";
  if (field === "total" && i.paidAmount && D(v).lte(D(i.paidAmount))) return `You recorded a part payment of ${i.paidAmount}. Remove it or mark the bill paid before lowering the total that far.`;
  return null;
}

/** Applies one correction and remembers what the reader had originally. Setting the original value back removes the marker. */
export function applyEdit(i: Invoice, field: string, value: string, at: ISODate): Invoice {
  const v = field === "currency" ? value.trim().toUpperCase() : value.trim(), before = readField(i, field);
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

/** A line as it was first read, before any correction: what tells repeated descriptions apart. */
const asRead = (i: Invoice, l: Invoice["lineItems"][number]) => [l.description.trim().toLowerCase(), l.quantity, i.edits?.[`line:${l.id}:unitPrice`]?.from ?? l.unitPrice, i.edits?.[`line:${l.id}:total`]?.from ?? l.total].join("|");

/** Carries the person's corrections from an earlier read onto a newer one. Lines are matched by description. */
export function carryEdits(older: Invoice, newer: Invoice): Invoice {
  let out = newer;
  for (const [field, e] of Object.entries(older.edits ?? {})) {
    const m = /^line:(.+):(unitPrice|total|quantity|taxRate)$/.exec(field);
    let target = field;
    if (m) {
      const was = older.lineItems.find((l) => l.id === m[1]);
      if (!was) continue;
      const described = (l: Invoice["lineItems"][number]) => l.description.trim().toLowerCase() === was.description.trim().toLowerCase();
      let then = older.lineItems.filter(described), now = newer.lineItems.filter(described);
      if (then.length > 1 || now.length > 1) {
        // Repeated descriptions: only lines that read the same in both copies are paired, so a re-ordered read cannot move a correction to another charge.
        const key = asRead(older, was);
        then = then.filter((l) => asRead(older, l) === key); now = now.filter((l) => asRead(newer, l) === key);
      }
      if (!now.length || then.length !== now.length) continue;
      target = `line:${now[then.indexOf(was)].id}:${m[2]}`;
    }
    out = applyEdit(out, target, e.to, e.at);
    // The newer read may already show the corrected value: keep the marker, so the next re-read inherits it too.
    if (readField(out, target) === e.to && !out.edits?.[target]) out = { ...out, edits: { ...out.edits, [target]: e } };
  }
  if (older.edits?.vendorName && out.vendorName === older.vendorName) out = { ...out, vendorId: older.vendorId };
  if (older.fx) out = { ...out, fx: older.fx };
  const settled = older.paymentStatus === "paid" ? older.total : older.paidAmount; // what the person says they already paid
  if (!settled || !D(settled).gt(0)) return out;
  if (D(settled).lt(D(out.total))) return { ...out, paidAmount: settled };
  const { paidAmount: _p, ...rest } = out; void _p;
  return { ...rest, paymentStatus: "paid" };
}
