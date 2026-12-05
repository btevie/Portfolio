import { D, str2, sum } from "../audit/money";
import type { AuditFinding, Invoice } from "../types";
import { weightedTaxFactor } from "../audit/rules/util";

export interface Cascade { direct: string; tax: string; fee: string; feeTax: string; total: string; feeLines: string[] }

const LINE_RULES = new Set(["arithmetic", "duplicate_line", "contract_rate", "price_history"]);
const PCT = /(\d{1,2}(?:[.,]\d+)?)\s*%/;

/**
 * Splits a finding's amount into the direct overcharge and its tax, then adds any percentage fee that was
 * demonstrably calculated on the subtotal (the fee states a %, and its amount matches that % of the items).
 * `total` = amount at stake + knock-on fee and the tax on that fee.
 */
export function cascadeFor(inv: Invoice, f: AuditFinding): Cascade | null {
  const atStake = D(f.amountAtRisk);
  if (atStake.lte(0) || !LINE_RULES.has(f.ruleId)) return null;
  const items = inv.lineItems.filter((l) => l.kind === "item");
  const rate = weightedTaxFactor(items, inv.taxRate);
  const direct = atStake.div(1 + rate);
  const base = sum(items.map((l) => D(l.total)));
  let fee = D(0), feeTax = D(0);
  const feeLines: string[] = [];
  for (const l of inv.lineItems) {
    if (l.kind !== "fee") continue;
    const m = PCT.exec(l.description);
    if (!m) continue;
    const p = D(m[1].replace(",", ".")).div(100);
    if (base.times(p).minus(D(l.total)).abs().gt("0.02")) continue; // not provably a share of the subtotal
    const extra = direct.times(p);
    fee = fee.plus(extra);
    feeTax = feeTax.plus(extra.times(D(l.taxRate ?? inv.taxRate ?? "0").div(100)));
    feeLines.push(l.description);
  }
  return {
    direct: str2(direct), tax: str2(atStake.minus(D(str2(direct)))), fee: str2(fee), feeTax: str2(feeTax),
    total: str2(atStake.plus(D(str2(fee))).plus(D(str2(feeTax)))), feeLines,
  };
}
