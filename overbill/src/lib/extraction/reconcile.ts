import { D, str2 } from "../audit/money";
import { parseISO } from "../audit/normalize";
import type { ExtractedInvoice } from "./types";

/**
 * The one trust signal that needs no model: do the numbers add up?
 *  lines − discounts + tax = total   (prices exclude tax)
 *  lines − discounts       = total   (prices already include tax)
 * A pass does not prove the read is right (a dropped line plus a misread tax can still balance), and some real bills do not
 * add up for honest reasons (deposits, earlier balances, rounding lines), so a miss is a prompt to look, never an error.
 */
export interface Reconciliation {
  status: "ok" | "off" | "na";
  /** Plain-language one-liner for the confirm screen. */
  message: string;
  /** What the lines imply the total should be (absent when it cannot be worked out). */
  expected?: string;
  stated?: string;
  /** Stated minus expected, to two decimals. */
  difference?: string;
  /** True when the stated total only balances if prices already include tax. */
  taxIncluded?: boolean;
  dateProblem?: string;
}

const TOLERANCE = D("0.02");

export function reconcile(e: Pick<ExtractedInvoice, "lines" | "discounts" | "taxAmount" | "total" | "date" | "dueDate" | "currency">, totalOverride?: string): Reconciliation {
  const dateProblem = e.date && e.dueDate && parseISO(e.date) !== null && parseISO(e.dueDate) !== null && e.dueDate < e.date ? "The due date is before the invoice date." : undefined;
  const stated = (totalOverride ?? e.total ?? "").trim();
  if (!e.lines.length || !/^-?\d+(\.\d+)?$/.test(stated)) return { status: "na", message: "Not enough was read to check the arithmetic.", dateProblem };
  let lines = D(0), discounts = D(0), tax = D(0), total = D(0);
  try {
    lines = e.lines.reduce((a, l) => a.plus(D(l.total)), D(0));
    discounts = D(e.discounts || "0");
    tax = D(e.taxAmount || "0");
    total = D(stated);
  } catch { return { status: "na", message: "Some amounts couldn't be checked.", dateProblem }; }
  const net = lines.minus(discounts);
  const withTax = net.plus(tax);
  const cur = e.currency;
  // Lines and tax can add up to the total by construction when a thousands group was split ("1 250,00" read as 250,00 next to a tax worked out on 1250).
  // No tax is more than half of the net, so a sum that "balances" with a tax that large was almost certainly made to balance by a misread figure.
  if (net.gt(0) && tax.gt(net.times("0.5"))) return { status: "off", message: `The tax (${cur} ${str2(tax)}) is more than half of the lines before tax (${cur} ${str2(net)}), which is not a normal tax rate. A figure was probably misread; check the lines and the tax.`, expected: str2(withTax), stated: str2(total), difference: str2(total.minus(withTax)), dateProblem };
  if (withTax.minus(total).abs().lte(TOLERANCE) && (withTax.eq(total) || !net.eq(total))) return { status: "ok", message: `Lines${tax.gt(0) ? " + tax" : ""} add up to the total (${cur} ${str2(total)}).`, expected: str2(withTax), stated: str2(total), difference: "0.00", dateProblem };
  if (net.minus(total).abs().lte(TOLERANCE)) return { status: "ok", taxIncluded: true, message: `Lines add up to the total (${cur} ${str2(total)}), so prices look like they already include tax.`, expected: str2(net), stated: str2(total), difference: "0.00", dateProblem };
  const diff = total.minus(withTax);
  return { status: "off", message: `The lines${tax.gt(0) ? " and tax" : ""} add up to ${cur} ${str2(withTax)}, but the total says ${cur} ${str2(total)} (${diff.gt(0) ? "+" : "−"}${str2(diff.abs())}). A line, the tax or the total may be misread.`, expected: str2(withTax), stated: str2(total), difference: str2(diff), dateProblem };
}

const sameAmount = (a: string, b: string): boolean => { try { return D(a.trim()).eq(D(b.trim())); } catch { return a.trim() === b.trim(); } };

/** The check as the confirm screen says it: a total that was added up from the lines agrees with them by construction, so it is not reported as a match. */
export function reviewReconcile(e: Parameters<typeof reconcile>[0] & Pick<ExtractedInvoice, "totalCalculated">, typed?: string): Reconciliation {
  const r = reconcile(e, typed);
  // The reader allows two cents of rounding; the check that releases a saved bill allows none. The screen says what the second one will say.
  if (r.status === "ok") {
    const off = D(r.stated!).minus(D(r.expected!));
    if (!off.isZero()) return { ...r, status: "off", difference: str2(off), message: `The total is ${e.currency} ${str2(off.abs())} ${off.gt(0) ? "more" : "less"} than the lines and tax. Rounding by the vendor can do this: compare with the bill.` };
  }
  if (!e.totalCalculated || r.status !== "ok" || !sameAmount(typed ?? e.total, e.total)) return r;
  return { status: "na", message: "No total was read from the bill. The one shown was added up from the lines, so compare it with the bill and type the printed total if it differs.", dateProblem: r.dateProblem };
}
