import { ruleCoverage, type RuleCoverage } from "./coverage";
import type { AuditResult } from "./audit/types";
import type { AppState, Invoice } from "./types";
import { vendorHref } from "./private-ref";

export interface Need { label: string; why: string; fix?: { label: string; href: string } }
export interface BillCoverage {
  total: number;
  /** Checks that had what they needed, and checks that ran with less than they wanted. */
  checked: number; limited: number; off: number;
  /** What the person can supply to make the checks stronger, most useful first. */
  needs: Need[];
  /** One line: "6 of 8 checks ran fully · 2 need your input". */
  line: string;
  /** Every check, for a detail list. */
  rules: RuleCoverage[];
}

/** Extra things the newer checks need, which no rule row can say. */
function extraNeeds(inv: Invoice, state: AppState): Need[] {
  const out: Need[] = [];
  const vendor = state.vendors.find((v) => v.id === inv.vendorId);
  if (inv.fxCharged && !inv.fxCharged.refRate) out.push({ label: "Reference exchange rate", why: "The conversion markup check needs the market rate for the bill's date.", fix: { label: "Add a rate", href: `/invoices/${inv.id}` } });
  if (vendor?.contract?.renewalDate && vendor.contract.noticeDays === undefined) out.push({ label: "Notice period", why: "A one-month notice is assumed for the renewal window until you enter the real one.", fix: { label: "Add notice days", href: vendorHref(vendor.id) } });
  return out;
}

/** "What was checked and what needs input" for one bill, from the rule coverage and the optional inputs the newer checks use. */
export function billCoverage(inv: Invoice, audit: AuditResult, state: AppState): BillCoverage {
  const rules = ruleCoverage(inv, audit, state);
  const limited = rules.filter((r) => r.status === "limited"), off = rules.filter((r) => r.status === "off");
  const needs: Need[] = [...limited.map((r) => ({ label: r.name, why: r.why ?? "", fix: r.fix })), ...extraNeeds(inv, state)];
  const checked = rules.filter((r) => r.status === "ran").length;
  const parts = [`${checked} of ${rules.length} checks ran fully`];
  if (needs.length) parts.push(`${needs.length} need${needs.length === 1 ? "s" : ""} your input`);
  if (off.length) parts.push(`${off.length} switched off`);
  return { total: rules.length, checked, limited: limited.length, off: off.length, needs, line: parts.join(" · "), rules };
}
