import { netOf } from "./audit/history";
import { parseISO } from "./audit/normalize";
import { modifiedZ, robustBaseline } from "./quant/robust";
import type { Invoice } from "./types";

export interface OutlierRow { invoice: Invoice; /** Why it looks unlike the others, or null. */ reason: string | null; excluded: boolean }

/** Every real bill of one vendor and currency, newest first, with the ones that look like a one-off or a bad read marked. Nothing is excluded automatically. */
export function outlierRows(invoices: Invoice[], vendorId: string, currency: string): OutlierRow[] {
  const bills = invoices.filter((i) => i.vendorId === vendorId && i.currency === currency && !i.isCredit && i.extraction !== "mock");
  // One median for the whole series: it barely moves with any single bill, and a long history stays fast.
  const nets = bills.filter((o) => !o.excludeFromHistory && parseISO(o.date) !== null && netOf(o).gt(0)).map((o) => Number(netOf(o)));
  const base = robustBaseline(nets);
  return bills.map((invoice) => {
    const net = Number(netOf(invoice));
    let reason: string | null = null;
    if (parseISO(invoice.date) === null) reason = "No readable date, so it is not used as history";
    else if (!(Number(invoice.total) > 0)) reason = "Nothing charged, so it is not used as history";
    else if (base && nets.length >= 5 && Math.abs(modifiedZ(net, base)) > 3.5 && Math.abs(net - base.median) > Math.abs(base.median) * 0.5)
      reason = `${net > base.median ? "Far above" : "Far below"} the usual ${base.median.toFixed(2)} (before fees and tax)`;
    return { invoice, reason, excluded: Boolean(invoice.excludeFromHistory) };
  }).sort((a, b) => b.invoice.date.localeCompare(a.invoice.date));
}
