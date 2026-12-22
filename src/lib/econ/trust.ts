import { isEarlier } from "../audit/history";
import { normalizeVendor } from "../audit/normalize";
import { arithmeticRule } from "../audit/rules/arithmetic";
import { duplicateInvoiceRule, duplicateLineRule } from "../audit/rules/duplicates";
import { unexpectedFeeRule } from "../audit/rules/fees";
import { taxRule } from "../audit/rules/tax";
import type { AuditContext } from "../audit/types";
import type { Invoice } from "../types";

/** Beta-Binomial vendor record. Prior Beta(1, 19): a 5% chance that any one bill has an error. */
export const PRIOR = { errors: 1, clean: 19 };
export const WATCH_AT = 0.15;
export const MIN_BILLS = 4;
/** Price thresholds are multiplied by this for a vendor on watch. A clean record never loosens them. */
export const WATCH_SCALE = 0.75;

export interface Trust { bills: number; flagged: number; pError: number; watch: boolean }

export function trustFrom(bills: number, flagged: number): Trust {
  const pError = (PRIOR.errors + flagged) / (PRIOR.errors + PRIOR.clean + bills);
  return { bills, flagged, pError, watch: bills >= MIN_BILLS && pError >= WATCH_AT };
}

// Only checks that do not depend on the price thresholds, so scrutiny cannot feed on itself.
const HARD = [arithmeticRule, taxRule, duplicateInvoiceRule, duplicateLineRule, unexpectedFeeRule];
const memo = new WeakMap<Invoice[], Map<string, { vendor: AuditContext["vendor"]; config: string; hit: boolean }>>();
const configKeys = new WeakMap<AuditContext["config"], string>();

function hasHardError(inv: Invoice, ctx: AuditContext): boolean {
  let m = memo.get(ctx.invoices);
  if (!m) memo.set(ctx.invoices, (m = new Map()));
  // The checks also read the vendor's agreed fees and the settings, which can change while the bill list stays the same.
  let config = configKeys.get(ctx.config);
  if (config === undefined) configKeys.set(ctx.config, (config = JSON.stringify(ctx.config)));
  const seen = m.get(inv.id);
  if (seen && seen.vendor === ctx.vendor && seen.config === config) return seen.hit;
  const hit = HARD.some((r) => r(inv, ctx).some((f) => f.classification === "LIKELY_ERROR"));
  m.set(inv.id, { vendor: ctx.vendor, config, hit });
  return hit;
}

const byVendor = new WeakMap<Invoice[], Map<string, Invoice[]>>();
function billsOf(list: Invoice[], vendor: string): Invoice[] {
  let m = byVendor.get(list);
  if (!m) {
    byVendor.set(list, (m = new Map()));
    for (const i of list) { if (i.isCredit) continue; const k = normalizeVendor(i.vendorName); const g = m.get(k); if (g) g.push(i); else m.set(k, [i]); }
  }
  return m.get(vendor) ?? [];
}

/** The vendor's record from its bills before `before` (all of them when omitted). */
export function vendorTrust(vendorName: string, ctx: AuditContext, before?: Invoice): Trust {
  const all = billsOf(ctx.invoices, normalizeVendor(vendorName));
  const bills = before ? all.filter((i) => i.id !== before.id && isEarlier(i, before)) : all;
  // Below the minimum nothing can put a vendor on watch, so the checks need not run.
  if (before && bills.length < MIN_BILLS) return trustFrom(bills.length, 0);
  return trustFrom(bills.length, bills.filter((i) => hasHardError(i, ctx)).length);
}
