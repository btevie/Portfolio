import { D, formatMoney } from "./audit/money";
import type { Invoice } from "./types";

export interface SplitShare { name: string; amount: string }

/** Splits `total` among `names` to the cent. Leftover cents go to the first people, so the shares always add up exactly. */
export function splitEvenly(total: string, names: string[]): SplitShare[] {
  const n = names.length;
  if (n < 1 || !/^\d+(\.\d{1,2})?$/.test(total.trim())) return [];
  const cents = D(total).times(100).toDecimalPlaces(0).toNumber();
  const base = Math.floor(cents / n), extra = cents - base * n;
  return names.map((name, i) => ({ name, amount: ((base + (i < extra ? 1 : 0)) / 100).toFixed(2) }));
}

/** Plain-text breakdown to paste into WhatsApp or a Tikkie request. No vendor account details, only what the person chooses to share. */
export function splitMessage(inv: Invoice, shares: SplitShare[], opts: { checked: boolean; mine?: string } = { checked: false }): string {
  const lines = inv.lineItems.filter((l) => l.kind === "item").map((l) => `• ${l.description}: ${formatMoney(l.total, inv.currency)}`);
  return [
    `${inv.vendorName}${inv.number ? ` · invoice ${inv.number}` : ""} · total ${formatMoney(inv.total, inv.currency)}`,
    ...lines,
    "",
    ...shares.map((s) => `${s.name}: ${formatMoney(s.amount, inv.currency)}${s.name === opts.mine ? " (your share)" : ""}`),
    "",
    opts.checked ? "Checked with Overbill: no open issues at the time of sharing." : "Not yet checked: open issues may remain.",
  ].join("\n");
}

export const whatsappLink = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;
