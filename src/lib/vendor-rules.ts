/**
 * Turns the person's repeated corrections for one vendor into a rule they can save with one click. Nothing is saved or
 * applied without that click, and a saved rule only touches bills added afterwards.
 */
import { normalizeDescription } from "./audit/normalize";
import { RULE_META } from "./audit/engine";
import { isTaxCategory, taxLabel } from "./tax-categories";
import type { AppState, Invoice, RuleId, VendorRule } from "./types";

export const REPEATS = 2;
export const MAX_VENDOR_RULES = 500;
type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
export type RuleDraft = DistributiveOmit<VendorRule, "id" | "createdAt">;

const ACTIONS = ["pay", "hold", "dispute"] as const;
const RATE = /^\d{1,2}(\.\d{1,3})?$/;

export function validVendorRule(x: unknown): x is VendorRule {
  if (!x || typeof x !== "object") return false;
  const r = x as Record<string, unknown>;
  const id = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 200;
  if (!id(r.id) || !id(r.vendorId) || typeof r.createdAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.createdAt)) return false;
  if (r.kind === "tax_rate") return typeof r.value === "string" && RATE.test(r.value);
  if (typeof r.match !== "string" || !r.match || r.match.length > 300) return false;
  return r.kind === "line_action" ? ACTIONS.includes(r.value as (typeof ACTIONS)[number]) : r.kind === "line_tax" && isTaxCategory(r.value);
}

const slot = (r: RuleDraft) => `${r.vendorId}|${r.kind}|${r.kind === "tax_rate" ? "" : r.match}`;
/** One rule per vendor, kind and line: a newer one replaces the older. */
export const addRule = (rules: VendorRule[] | undefined, rule: VendorRule): VendorRule[] => [...(rules ?? []).filter((r) => slot(r) !== slot(rule)), rule].slice(-MAX_VENDOR_RULES);

/** Fills in only what the bill and the person have left open. */
export function applyVendorRules(inv: Invoice, rules: VendorRule[] | undefined): Invoice {
  const mine = (rules ?? []).filter((r) => r.vendorId === inv.vendorId);
  if (!mine.length || inv.isCredit) return inv;
  let out = inv;
  for (const r of mine) {
    if (r.kind === "tax_rate") {
      if (out.taxRate === undefined && !out.lineItems.some((l) => l.taxRate)) out = { ...out, taxRate: r.value, taxRateByUser: true };
      continue;
    }
    const key = r.kind === "line_action" ? "action" : "taxCategory";
    out = { ...out, lineItems: out.lineItems.map((l) => (l[key] === undefined && normalizeDescription(l.description) === r.match ? { ...l, [key]: r.value } : l)) };
  }
  return out;
}

export type Suggestion = { key: string; title: string; detail: string } & ({ rule: RuleDraft } | { mute: RuleId; vendorId: string });

export function suggestRules(state: AppState, vendorId: string, asOf: string = new Date().toLocaleDateString("en-CA")): Suggestion[] {
  const bills = state.invoices.filter((i) => i.vendorId === vendorId && !i.isCredit);
  const saved = (state.vendorRules ?? []).filter((r) => r.vendorId === vendorId);
  const tally = new Map<string, { bills: Set<string>; rule: RuleDraft; label: string }>();
  const count = (billId: string, rule: RuleDraft, label: string) => {
    const k = `${slot(rule)}|${rule.value}`;
    const t = tally.get(k) ?? { bills: new Set<string>(), rule, label };
    t.bills.add(billId); tally.set(k, t);
  };
  for (const b of bills) {
    if (b.taxRateByUser && b.taxRate) count(b.id, { vendorId, kind: "tax_rate", value: Number.isFinite(Number(b.taxRate)) ? String(Number(b.taxRate)) : b.taxRate }, "");
    for (const l of b.lineItems) {
      const match = normalizeDescription(l.description);
      if (!match) continue;
      if (l.action && l.action !== "pay") count(b.id, { vendorId, kind: "line_action", match, value: l.action }, l.description);
      if (l.taxCategory) count(b.id, { vendorId, kind: "line_tax", match, value: l.taxCategory }, l.description);
    }
  }
  const out: Suggestion[] = [];
  const taken = new Set<string>();
  for (const [key, t] of [...tally].sort((a, b) => b[1].bills.size - a[1].bills.size)) {
    const s = slot(t.rule);
    if (t.bills.size < REPEATS || taken.has(s) || saved.some((r) => slot(r) === s)) continue;
    taken.add(s);
    out.push({ key, rule: t.rule, title: describeRule(t.rule, t.label), detail: `You did this on ${t.bills.size} bills.` });
  }
  const dismissed = new Map<RuleId, Set<string>>();
  for (const [findingId, d] of Object.entries(state.decisions)) {
    if (d !== "dismissed") continue;
    const bill = bills.find((b) => findingId.startsWith(`${b.id}:`));
    const ruleId = RULE_META.find((r) => findingId.split(":")[1] === r.id)?.id;
    if (bill && ruleId) dismissed.set(ruleId, (dismissed.get(ruleId) ?? new Set()).add(bill.id));
  }
  for (const [ruleId, ids] of dismissed) {
    if (ids.size < REPEATS || state.settings.exceptions.some((e) => e.vendorId === vendorId && e.ruleId === ruleId && (!e.expiresOn || e.expiresOn >= asOf))) continue;
    out.push({ key: `mute|${ruleId}`, mute: ruleId, vendorId, title: `Stop the "${RULE_META.find((r) => r.id === ruleId)!.name}" check for this vendor`, detail: `You dismissed it on ${ids.size} bills.` });
  }
  return out;
}

export function describeRule(r: RuleDraft, label?: string): string {
  if (r.kind === "tax_rate") return `Use ${r.value}% tax when a bill states none`;
  const name = `"${label || r.match}"`;
  return r.kind === "line_tax" ? `Tag ${name} as ${taxLabel(r.value)}` : `Mark ${name} as ${r.value}`;
}
