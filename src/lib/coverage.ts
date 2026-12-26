import { LINE_RULES, RULES } from "./audit/engine";
import { isSummaryOnly } from "./audit/input-detail";
import type { AuditResult } from "./audit/types";
import type { AppState, Invoice, RuleId } from "./types";
import { vendorHref } from "./private-ref";

export interface RuleCoverage {
  id: RuleId;
  name: string;
  /** ran: had what it needs. limited: ran but could not compare much. off: you switched it off. */
  status: "ran" | "limited" | "off";
  /** For limited / off: what is missing, and what would fix it. */
  why?: string;
  /** Where to supply what is missing, when the person can. */
  fix?: { label: string; href: string };
}

const counts = new WeakMap<Invoice[], Map<string, number>>();
function billsOf(list: Invoice[], vendorId: string): number {
  let m = counts.get(list);
  if (!m) { m = new Map(); for (const i of list) if (!i.isCredit) m.set(i.vendorId, (m.get(i.vendorId) ?? 0) + 1); counts.set(list, m); }
  return m.get(vendorId) ?? 0;
}

/**
 * Which checks actually had something to compare on this bill. A bill with no findings is only reassuring if the
 * checks could see something, so this says what each one could and could not look at.
 */
export function ruleCoverage(inv: Invoice, audit: AuditResult, state: AppState): RuleCoverage[] {
  const vendor = state.vendors.find((v) => v.id === inv.vendorId);
  const rates = state.contractRates.filter((r) => r.vendorId === inv.vendorId).length;
  const prior = audit.comparison.sampleSize;
  const addBill = { label: "Add an earlier bill", href: "/invoices/new" };
  return RULES.map((r): RuleCoverage => {
    const base = { id: r.id, name: r.name };
    if (state.settings.disabledRules.includes(r.id)) return { ...base, status: "off", why: "You switched this check off in Settings.", fix: { label: "Turn it on", href: "/settings?tab=monitoring" } };
    if (LINE_RULES.has(r.id) && isSummaryOnly(inv)) return { ...base, status: "limited", why: "Skipped: this bill gives only a total (SUMMARY_ONLY), so there are no lines to check. Add the line items to run it." };
    switch (r.id) {
      case "price_history":
        if (!audit.comparison.reliable) return { ...base, status: "limited", why: `Only ${prior} earlier bill${prior === 1 ? "" : "s"} from this vendor. It needs more history before it compares prices.`, fix: addBill };
        break;
      case "unexpected_fee":
        if (prior === 0) return { ...base, status: "limited", why: "No earlier bills from this vendor to compare fees against.", fix: addBill };
        break;
      case "contract_rate":
        if (rates === 0 && !vendor?.expectedAmount && !vendor?.contract?.upliftCapPct) return { ...base, status: "limited", why: "You have not entered an agreed rate, expected amount or price cap for this vendor. Add one on the vendor page.", fix: { label: "Add an agreed rate", href: vendorHref(inv.vendorId) } };
        break;
      case "tax":
        if (!inv.taxRate && !inv.lineItems.some((l) => l.taxRate)) return { ...base, status: "limited", why: "No tax rate found on this bill, so the tax amount could not be recomputed." };
        break;
      case "duplicate_invoice":
        if (billsOf(state.invoices, inv.vendorId) - (inv.isCredit ? 0 : 1) <= 0) return { ...base, status: "limited", why: "No other bills from this vendor to compare against.", fix: addBill };
        break;
    }
    return { ...base, status: "ran" };
  });
}
