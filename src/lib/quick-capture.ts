import { D, isValidDecimal } from "./audit/money";
import { normalizeVendor } from "./audit/normalize";
import { isCurrency, SYMBOLS } from "./currencies";
import { newId } from "./ids";
import { toAmount } from "./payments/match";
import type { Currency, Invoice, ISODate, RecoveryRecord, Vendor } from "./types";

export interface Capture { vendor: string; billed: string; expected?: string; reason: string; currency?: Currency; atStake: string }

const EXPECTED = /\s(?:expected|exp|should be|agreed|instead of)\s*:?\s+/i;
const MONEY = /(?<=\s|^)([€$£¥]\s?|[A-Z]{3}\s)?(\d[\d.,]*)(\s?€|\s[A-Z]{3})?(?=\s|$)/g;

function amounts(s: string, allowZero = false) {
  return [...s.matchAll(MONEY)].flatMap((m) => {
    const value = toAmount(m[2].replace(/[.,]$/, ""));
    if (!value || !isValidDecimal(value) || (allowZero ? D(value).lt(0) : D(value).lte(0))) return [];
    const pre = (m[1] ?? "").trim(), post = (m[3] ?? "").trim();
    // A three-letter word is a currency only when recognised; otherwise it belongs to the vendor name or the reason.
    const preOk = !pre || pre.length < 3 || isCurrency(pre), postOk = !post || post.length < 3 || isCurrency(post);
    const mark = (preOk ? pre : "") || (postOk ? post : "");
    const currency = SYMBOLS[mark] ?? (isCurrency(mark) ? mark : undefined);
    const at = m.index + (preOk ? 0 : m[1].length), end = m.index + m[0].length - (postOk ? 0 : m[3].length);
    const explicit = Boolean(mark) || /[.,]\d/.test(m[2]);
    return [{ value: D(value).toFixed(Math.max(2, D(value).decimalPlaces())), currency, at, end, explicit }];
  });
}

/** Reads "Vendor 64.90 expected 49.99 duplicate". Local string work only. */
export function parseCapture(input: string): Capture | { error: string } {
  const text = ` ${input.trim().slice(0, 300)}`;
  const split = EXPECTED.exec(text);
  const head = split ? text.slice(0, split.index) : text;
  const found = amounts(head);
  // Prefer an amount written with decimals or a currency mark, so numbers in the reason ("charged 2 times") are not the bill.
  const marked = found.filter((a) => a.explicit);
  const billed = marked.length ? marked[marked.length - 1] : found[found.length - 1]; // else last, so "Office 365 12" keeps 365 in the name
  if (billed && !marked.length && found.length > 1 && /[A-Za-z]/.test(head.slice(found[found.length - 2].end, billed.at))) return { error: "Write the billed amount with decimals or a currency symbol, for example: Acme 64.90 duplicate" };
  if (!billed) return { error: "Add the billed amount, for example: Acme 64.90 expected 49.99 duplicate" };
  const vendor = head.slice(0, billed.at).trim();
  if (!vendor) return { error: "Start with the vendor's name." };
  let expected: string | undefined, rest = head.slice(billed.end), currency = billed.currency;
  if (split) {
    const tail = ` ${text.slice(split.index + split[0].length)}`;
    const e = amounts(tail, true)[0];
    if (!e || tail.slice(0, e.at).trim()) return { error: "Put the expected amount right after “expected”." };
    if (e.currency && currency && e.currency !== currency) return { error: "Both amounts must be in the same currency." };
    expected = e.value; currency ??= e.currency; rest += ` ${tail.slice(e.end)}`;
  }
  const reason = rest.replace(/\s+/g, " ").trim();
  const diff = expected !== undefined ? D(billed.value).minus(expected) : /\b(duplicate|double|twice|cancell?ed)\b/i.test(reason) ? D(billed.value) : D(0);
  return { vendor: vendor.slice(0, 200), billed: billed.value, expected, reason, currency, atStake: (diff.gt(0) ? diff : D(0)).toFixed(Math.max(2, diff.decimalPlaces())) };
}

export interface Draft { invoice: Invoice; newVendor?: Vendor; dispute?: Omit<RecoveryRecord, "id" | "createdAt" | "updatedAt" | "status"> }

/** The currency a saved draft uses: what was typed, else the vendor's usual one, else the preferred one. */
export const draftCurrency = (c: Capture, vendors: Vendor[], fallback: Currency): Currency => c.currency ?? vendors.find((v) => normalizeVendor(v.name) === normalizeVendor(c.vendor))?.expectedCurrency ?? fallback;

export function buildDraft(c: Capture, vendors: Vendor[], fallback: Currency, today: ISODate, termsDays: number): Draft {
  const known = vendors.find((v) => normalizeVendor(v.name) === normalizeVendor(c.vendor));
  const currency = draftCurrency(c, vendors, fallback);
  const id = `inv-${newId().slice(0, 8)}`;
  const vendor: Vendor = known ?? { id: `ven-${newId().slice(0, 8)}`, name: c.vendor, category: "Other", billing: "fixed", monitoring: { enabled: true, notify: true }, ...(c.expected ? { expectedAmount: c.expected, expectedCurrency: currency } : {}) };
  const due = new Date(Date.parse(`${today}T00:00:00Z`) + termsDays * 86_400_000).toISOString().slice(0, 10);
  const invoice: Invoice = {
    id, vendorId: vendor.id, vendorName: vendor.name, number: `QC-${id.slice(4).toUpperCase()}`, date: today, dueDate: due, currency,
    lineItems: [{ id: `${id}-1`, description: c.reason || "Quick capture", quantity: "1", unitPrice: c.billed, total: c.billed, kind: "item" }],
    subtotal: c.billed, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: c.billed, paymentStatus: "unpaid", source: "upload", extraction: "text",
    readNotes: ["Typed as a one-line quick capture: date, due date and number were filled in for you"], createdAt: Date.now(),
  };
  if (D(c.atStake).lte(0)) return { invoice, newVendor: known ? undefined : vendor };
  const why = c.reason || "amount higher than expected";
  return {
    invoice, newVendor: known ? undefined : vendor,
    dispute: {
      vendorId: vendor.id, vendorName: vendor.name, invoiceId: id, currency, amount: c.atStake, source: "user",
      title: `${vendor.name}: ${why}`.slice(0, 300),
      notes: `Draft, not sent. Hello ${vendor.name}, I was billed ${currency} ${c.billed}${c.expected ? ` but expected ${currency} ${c.expected}` : ""} (${why}). Please explain, or correct the difference of ${currency} ${c.atStake}.`,
    },
  };
}
