import { findingNamesLine } from "./audit/engine";
import { D, formatMoney } from "./audit/money";
import { windowLabel } from "./audit/clauses";
import { ratesOn } from "./ledger/rates";
import { centCheck } from "./evidence-bundle";
import type { AuditFinding, ContractRate, Invoice, Vendor } from "./types";

/**
 * Where a finding comes from, as pointers a person can check: the invoice line, the date, the agreed term, the earlier bill and the sum to the cent.
 * `anchor` is the id of an element on the invoice page (the page scrolls to it); `href` is for a source on another page.
 */
export type CiteKind = "line" | "date" | "total" | "contract" | "history";
export interface Citation { kind: CiteKind; label: string; detail: string; anchor?: string; href?: string }
export interface CiteContext { contractRates?: ContractRate[]; vendor?: Vendor; invoices?: Invoice[] }

export const anchorFor = {
  line: (id: string) => `src-line-${id}`,
  issue: "src-date-issue",
  due: "src-date-due",
  total: "src-total",
} as const;

const cents = (v: ReturnType<typeof D>) => v.toDecimalPlaces(2).toFixed(2);

function linesFor(inv: Invoice, f: AuditFinding) {
  const byId = inv.lineItems.filter((l) => findingNamesLine(f.id, l.id));
  if (byId.length) return byId;
  const text = `${f.title}\n${f.evidence.join("\n")}`;
  return inv.lineItems.filter((l) => l.description.length >= 3 && text.includes(`"${l.description}"`));
}

/** Every citation for one finding, in reading order. Always at least one: the total the finding was measured against. */
export function citationsFor(f: AuditFinding, inv: Invoice, ctx: CiteContext = {}): Citation[] {
  const out: Citation[] = [];
  const m = (v: string) => formatMoney(v, inv.currency);
  const lines = linesFor(inv, f);
  for (const l of lines) {
    const computed = D(l.quantity).times(D(l.unitPrice));
    const diff = D(l.total).minus(computed.toDecimalPlaces(2));
    out.push({ kind: "line", label: `Line “${l.description}”`, anchor: anchorFor.line(l.id),
      detail: `${l.quantity} × ${l.unitPrice} = ${cents(computed)}; the bill says ${cents(D(l.total))}${diff.isZero() ? "" : ` (off by ${cents(diff)})`}` });
  }
  if (f.ruleId === "dates" || /:(dates?|due|terms)(-|:|$)/i.test(f.id)) {
    out.push({ kind: "date", label: "Invoice date", detail: inv.date, anchor: anchorFor.issue });
    out.push({ kind: "date", label: "Due date", detail: inv.dueDate, anchor: anchorFor.due });
  }
  if (["arithmetic", "tax", "duplicate_invoice"].includes(f.ruleId) || !out.length) {
    const rows = centCheck(inv).totals;
    const row = rows.find((r) => !D(r.difference).isZero()) ?? rows[rows.length - 1];
    out.push({ kind: "total", label: D(row.difference).isZero() ? "The total adds up" : "The total is off", anchor: anchorFor.total, detail: D(row.difference).isZero() ? m(inv.total) : `should be ${cents(D(row.computed))}, bill says ${cents(D(row.stated))} (off by ${cents(D(row.difference))})` });
  }
  if (f.ruleId === "contract_rate" || f.ruleId === "price_history" || /:cap|dom-tariff|dom-promo|renewal/.test(f.id)) {
    const text = lines.map((l) => l.description.toLowerCase()).join(" ");
    const rates = ratesOn(ctx.contractRates ?? [], inv.date).filter((r) => r.vendorId === inv.vendorId && r.currency === inv.currency && text.includes(r.match.toLowerCase()));
    for (const r of rates) out.push({ kind: "contract", label: `Agreed rate “${r.match}”`, detail: `${r.unitPrice} ${r.currency} per ${r.unit}${r.validFrom || r.validTo ? `, ${windowLabel(r)}` : ""}${r.note ? `, ${r.note}` : ""}`, href: `/vendors/${inv.vendorId}` });
    const c = ctx.vendor?.contract;
    if (c?.upliftCapPct && /:cap/.test(f.id)) out.push({ kind: "contract", label: "Price-rise cap", detail: `at most ${c.upliftCapPct}% at renewal${c.renewalDate ? `, renewal ${c.renewalDate}` : ""}`, href: `/vendors/${inv.vendorId}` });
    const t = ctx.vendor?.contract?.tariffs?.find((x) => text.includes(x.match.toLowerCase()) || f.title.toLowerCase().includes(x.match.toLowerCase()));
    if (t && /dom-/.test(f.id)) out.push({ kind: "contract", label: `Your tariff “${t.match}”`, detail: `${t.tiers.map((x) => `${x.upTo ? `up to ${x.upTo}` : "above"} at ${x.price}`).join(", ")}${t.promoPrice ? `; promo ${t.promoPrice} until ${t.promoEnds ?? "unknown"}` : ""}`, href: `/vendors/${inv.vendorId}` });
  }
  for (const r of ctx.vendor?.contract?.feeRules ?? []) if (f.id.includes(`:rule-${r.id}-`)) out.push({ kind: "contract", label: `Fee rule “${r.match}”`, detail: `${r.allowed ? (r.maxAmount ? `allowed up to ${r.maxAmount} ${r.currency}` : "allowed") : "not allowed"}, ${windowLabel(r)}`, href: `/vendors/${inv.vendorId}` });
  if (["price_history", "unexpected_fee", "duplicate_invoice"].includes(f.ruleId) || /cusum|holt|ols|forensic|quant/.test(f.id)) {
    const prior = (ctx.invoices ?? []).filter((o) => o.id !== inv.id && o.vendorId === inv.vendorId && o.currency === inv.currency && !o.isCredit && o.date <= inv.date)
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)[0];
    if (prior) out.push({ kind: "history", label: `Earlier bill ${prior.number}`, detail: `${prior.date}, ${formatMoney(prior.total, prior.currency)}`, href: `/invoices/${prior.id}` });
  }
  return out;
}

/** The same citations as plain lines, for a letter, a dispute pack or a CSV cell. */
export const citationLines = (cs: Citation[]): string[] => cs.map((c) => `${c.label}: ${c.detail}`);
