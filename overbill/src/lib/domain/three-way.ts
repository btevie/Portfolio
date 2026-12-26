import { ratesOn } from "../ledger/rates";
import { toMinor } from "../engine/minor";
import { D, Decimal, formatMoney, round2, str2 } from "../audit/money";
import { normalizeDescription, parseISO } from "../audit/normalize";
import { makeFinding, lineTaxFactor, withTax } from "../audit/rules/util";
import type { Rule } from "../audit/types";
import { splitCsv } from "../extraction/parsers";
import type { ContractRate, Invoice, UsageRecord } from "../types";

export const MAX_USAGE = 500;

/** "month,item,quantity" rows (a header row is optional). Month is YYYY-MM or a full date. */
export function parseUsageLog(text: string): { records: UsageRecord[]; error?: string } {
  const rows = splitCsv(text.trim(), text.includes(";") ? ";" : text.includes("\t") ? "\t" : ",").filter((r) => r.some((c) => c.trim()));
  if (rows[0] && /^(month|period|maand|date|datum)$/i.test(rows[0][0].trim())) rows.shift(); // only a real header is skipped: a mistyped first row must be reported
  if (!rows.length) return { records: [], error: "Paste rows like: 2026-11, Seats, 12" };
  if (rows.length > MAX_USAGE) return { records: [], error: `Keep the log under ${MAX_USAGE} rows.` };
  const records: UsageRecord[] = [];
  for (const [n, r] of rows.entries()) {
    const [month = "", match = "", quantity = ""] = r.map((c) => c.trim());
    const mm = /^(\d{4})-(0[1-9]|1[0-2])(-\d{2})?$/.exec(month);
    if (!mm || !match || match.length > 120 || !/^\d{1,9}(\.\d{1,6})?$/.test(quantity)) return { records: [], error: `Row ${n + 1} should be: month (YYYY-MM), item, quantity.` };
    records.push({ month: `${mm[1]}-${mm[2]}`, match, quantity });
  }
  return { records };
}

export interface ThreeWayRow {
  match: string; lineId: string;
  billedQty: string; usedQty: string | null;
  billedUnit: string; contractUnit: string | null;
  /** Billed units with no delivery behind them, priced at the billed unit price (cents). */
  phantomCents: number;
  /** Price above the contract rate on the billed quantity (cents). */
  escalationCents: number;
}

/** Contract rate ↔ invoice ↔ usage log. A usage record belongs to the bill dated in the same month. Several lines for one item are added up. */
export function threeWayMatch(inv: Invoice, rates: ContractRate[], usage: UsageRecord[]): ThreeWayRow[] {
  rates = ratesOn(rates, inv.date);
  const month = inv.date.slice(0, 7), rows: ThreeWayRow[] = [], claimed = new Set<string>();
  const cents = (d: Decimal) => Number(toMinor(Decimal.max(0, d).toFixed(2), "EUR"));
  const items = inv.lineItems.filter((l) => l.kind === "item");
  const names = [...new Set([...usage.filter((u) => u.month === month).map((u) => u.match), ...rates.filter((r) => r.vendorId === inv.vendorId && r.currency === inv.currency).map((r) => r.match)])];
  for (const match of names.sort((a, b) => b.length - a.length)) {
    const key = normalizeDescription(match);
    const lines = items.filter((l) => !claimed.has(l.id) && normalizeDescription(l.description).includes(key));
    if (!lines.length) continue;
    lines.forEach((l) => claimed.add(l.id));
    const qty = lines.reduce((a, l) => a.plus(D(l.quantity)), D(0)), total = lines.reduce((a, l) => a.plus(D(l.total)), D(0));
    const unit = qty.gt(0) ? total.div(qty) : D(0);
    const records = usage.filter((u) => u.month === month && normalizeDescription(u.match) === key);
    const used = records.length ? records.reduce((a, u) => a.plus(D(u.quantity)), D(0)) : null;
    const rate = rates.find((r) => r.vendorId === inv.vendorId && r.currency === inv.currency && normalizeDescription(r.match) === key);
    rows.push({
      match, lineId: lines[0].id, billedQty: qty.toString(), usedQty: used?.toString() ?? null, billedUnit: str2(unit), contractUnit: rate?.unitPrice ?? null,
      phantomCents: used ? cents(round2(qty.minus(used).times(unit))) : 0,
      escalationCents: rate ? cents(round2(unit.minus(D(rate.unitPrice)).times(qty))) : 0,
    });
  }
  return rows;
}

/** Phantom quantities become findings. Rate escalations are already raised by the contract-rate rule, so they are only shown in the table. */
export const usageRules: Rule = (inv, ctx) => {
  const usage = ctx.vendor?.contract?.usage;
  if (!usage?.length || parseISO(inv.date) === null) return [];
  return threeWayMatch(inv, ctx.contractRates, usage).filter((r) => r.phantomCents > 0 && r.usedQty !== null).map((r) => {
    const line = inv.lineItems.find((l) => l.id === r.lineId)!;
    const extra = D(r.phantomCents).div(100), risk = withTax(extra, lineTaxFactor(inv, line.taxRate)), m = (v: Decimal.Value) => formatMoney(v, inv.currency);
    return makeFinding(inv, {
      ruleId: "contract_rate", key: `dom-phantom-line-${line.id}`, classification: "REVIEW_NEEDED", severity: "high",
      title: `Billed ${r.billedQty}, delivery log shows ${r.usedQty}: "${r.match}"`,
      explanation: `Your usage or delivery log for ${inv.date.slice(0, 7)} supports ${r.usedQty} units. The bill charges ${r.billedQty}.`,
      expected: `${r.usedQty} units`, actual: `${r.billedQty} units`, difference: m(risk),
      evidence: [`Line "${line.description}": billed quantity ${r.billedQty} at ${r.billedUnit}`, `Usage log ${inv.date.slice(0, 7)} "${r.match}": ${r.usedQty}`, `Difference at billed price: ${str2(extra)}`],
      confidence: "medium", confidenceReason: "Compares the bill with the log you provided.",
      uncertainty: "A minimum commitment, or billing in advance, can make the higher quantity correct.",
      recommendedAction: "Send the log and ask for the unused units to be credited.", amountAtRisk: risk,
    });
  });
};
