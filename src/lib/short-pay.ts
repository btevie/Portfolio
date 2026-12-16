import { fromMinor, toMinor } from "./engine/minor";
import type { Invoice } from "./types";

/** An unresolved overcharge you hold a credit claim for: the reference of the earlier dispute or credit note, and the amount, as text in the bill's currency. */
export interface DisputedCredit { ref: string; amount: string; description?: string }
export interface ShortPay {
  invoiceId: string; invoiceNumber: string; currency: string;
  /** Minor units as text, so the BigInt arithmetic survives JSON. */
  invoiceTotal: string; creditTotal: string; netPaid: string;
  /** Credit that could not be used because it exceeds the invoice; the invoice is never paid below zero. */
  creditLeft: string;
  credits: { ref: string; amount: string; used: string }[];
  /** The equation, in the bill's own number format. */
  equation: string;
  /** Plain-text remittance advice to send with the payment. */
  remittance: string;
}

const Z = BigInt(0);

/**
 * Pays a later invoice short by an unresolved overcharge from an earlier one, with the reasoning spelled out for the vendor's accounts team:
 * Invoice total − disputed credit ref(s) = net paid. Integer minor units only. Credits are applied in the order given and never push the
 * payment below zero; any credit not used stays open (`creditLeft`). Pure: nothing is recorded until the person sends the payment.
 */
export function buildShortPay(inv: Pick<Invoice, "id" | "number" | "currency" | "total" | "vendorName" | "isCredit">, credits: DisputedCredit[], opts: { paidOn?: string; payer?: string } = {}): ShortPay | { error: string } {
  if (inv.isCredit) return { error: "A credit note cannot be short-paid." };
  const cur = inv.currency, total = toMinor(inv.total, cur);
  if (total <= Z) return { error: "The invoice total must be above zero." };
  const clean = credits.filter((c) => c.ref.trim());
  if (!clean.length) return { error: "Give the reference of the disputed credit." };
  if (new Set(clean.map((c) => c.ref.trim().toLowerCase())).size !== clean.length) return { error: "The same credit reference is listed twice." };
  let left = total, used = Z, unused = Z;
  const rows = clean.map((c) => {
    const amt = toMinor(c.amount, cur);
    const take = amt <= Z ? Z : amt < left ? amt : left;
    left -= take; used += take; unused += (amt > Z ? amt : Z) - take;
    return { ref: c.ref.trim(), amount: fromMinor(amt > Z ? amt : Z, cur), used: fromMinor(take, cur), label: c.description?.trim() };
  });
  if (used <= Z) return { error: "The credit amount must be above zero." };
  const f = (n: bigint) => `${fromMinor(n, cur)} ${cur}`;
  const equation = `${f(total)} (invoice ${inv.number}) − ${rows.filter((r) => r.used !== fromMinor(Z, cur)).map((r) => `${r.used} ${cur} (credit ref ${r.ref})`).join(" − ")} = ${f(left)} net paid`;
  const remittance = [
    `Remittance advice${opts.payer ? ` from ${opts.payer}` : ""}${opts.paidOn ? `, ${opts.paidOn}` : ""}`,
    `To: ${inv.vendorName}`,
    `Invoice ${inv.number}: ${f(total)}`,
    ...rows.filter((r) => r.used !== fromMinor(Z, cur)).map((r) => `Less disputed credit ${r.ref}${r.label ? ` (${r.label})` : ""}: −${r.used} ${cur}`),
    `Net paid: ${f(left)}`,
    left === Z ? "The invoice is fully offset by the credit; no payment is sent." : `We have paid ${f(left)} in settlement of invoice ${inv.number} after deducting the amount above.`,
    "The deduction is an offset against an overcharge we have disputed and not yet had credited. Please issue the credit note, or reply with your reasons within 14 days.",
    ...(unused > Z ? [`Credit not yet used (${f(unused)}) remains open with you.`] : []),
  ].join("\n");
  return { invoiceId: inv.id, invoiceNumber: inv.number, currency: cur, invoiceTotal: total.toString(), creditTotal: used.toString(), netPaid: left.toString(), creditLeft: unused.toString(),
    credits: rows.map(({ ref, amount, used: u }) => ({ ref, amount, used: u })), equation, remittance };
}
