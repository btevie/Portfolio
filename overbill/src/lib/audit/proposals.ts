/**
 * Ways a bill that does not add up could be read so that it does, to the cent: signs read the wrong way round, the amounts column
 * being another one, or prices that already include tax. Proposals to check against the original; nothing here changes a figure.
 */
import { signFlipSets } from "../engine/sign-flip";
import { fromMinor, mulMinor, toMinor } from "../engine/minor";
import { CREDIT_OR_ADJUSTMENT } from "../extraction/two-pass";
import type { Invoice } from "../types";
import { D, formatMoney } from "./money";
import { holdOf, residualOf } from "./verified";

/** Sets of line indexes that close the gap with their signs flipped. Credit and adjustment lines are tried on their own first. */
export function signSets(lines: readonly { description: string; total: string }[], gapMinor: bigint, currency: string): number[][] {
  const amounts = lines.map((l) => toMinor(l.total, currency));
  const worded = signFlipSets(amounts.map((a, i) => (CREDIT_OR_ADJUSTMENT.test(lines[i].description) ? a : BigInt(0))), gapMinor).sets;
  return worded.length ? worded : signFlipSets(amounts, gapMinor).sets;
}

export type TaxMode = "added" | "included" | "none";
export type Column = "quantity" | "unitPrice" | "total";
export interface Reading { tax: TaxMode; amountColumn: Column; score: number; reconciles: boolean; allRows: boolean }
export interface Figures { rows: readonly (readonly [quantity: string, unitPrice: string, total: string])[]; total: string; taxAmount: string; taxRate?: string; currency: string }

const COLUMNS: Column[] = ["total", "unitPrice", "quantity"];

/**
 * Scores every tax mode together with every choice of which column holds the line amounts (quantity and unit price multiply the same
 * either way round). One point per row that multiplies out, then the bill total and the tax figure; best first, the reading as printed winning ties.
 */
export function scoreReadings(f: Figures): Reading[] {
  const c = f.currency, total = toMinor(f.total || "0", c), tax = toMinor(f.taxAmount || "0", c);
  const out: Reading[] = [];
  for (const amountColumn of COLUMNS) {
    const at = ["quantity", "unitPrice", "total"].indexOf(amountColumn);
    const rowsOk = f.rows.filter((r) => { const [a, b] = r.filter((_, i) => i !== at); return mulMinor(a, b, c) === toMinor(r[at], c); }).length;
    const sum = f.rows.reduce((s, r) => s + toMinor(r[at], c), BigInt(0));
    for (const mode of ["added", "included", "none"] as TaxMode[]) {
      if ((mode === "none") !== (tax === BigInt(0))) continue;
      const reconciles = total === (mode === "added" ? sum + tax : sum);
      // The printed rate is a second witness: it must give the printed tax, to the cent, from the base this mode implies.
      let rateFits = false;
      if (mode !== "none" && f.taxRate) {
        const rate = D(f.taxRate), base = D(fromMinor(mode === "added" ? sum : total, c));
        const due = mode === "added" ? base.times(rate).div(100) : base.times(rate).div(rate.plus(100));
        rateFits = toMinor(due.toFixed(6), c) === tax;
      }
      out.push({ tax: mode, amountColumn, reconciles, allRows: rowsOk === f.rows.length, score: rowsOk * 2 + (reconciles ? f.rows.length + 1 : 0) + (rateFits ? 2 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

export function reviewProposals(inv: Invoice): string[] {
  if (!holdOf(inv)) return [];
  const out: string[] = [], c = inv.currency, money = (v: string) => formatMoney(v, c);
  const r = residualOf(inv);
  if (r && r.residualMinor !== BigInt(0)) {
    for (const set of signSets(inv.lineItems, r.residualMinor, c).slice(0, 3)) {
      const named = set.map((i) => `"${inv.lineItems[i].description.slice(0, 60)}" as ${money(fromMinor(-toMinor(inv.lineItems[i].total, c), c))}`);
      out.push(`If you read ${named.join(" and ")}, the bill adds up to the cent. Check the sign${set.length > 1 ? "s" : ""} on the original.`);
    }
  }
  const readings = scoreReadings({ rows: inv.lineItems.map((l) => [l.quantity, l.unitPrice, l.total] as const), total: inv.total, taxAmount: inv.taxAmount, taxRate: inv.taxRate, currency: c });
  const failsAsRead = (!!r && r.residualMinor !== BigInt(0)) || !readings.some((x) => x.amountColumn === "total" && x.allRows);
  const fits = readings.filter((x) => x.reconciles && x.allRows);
  // Offered only when exactly one column can hold the amounts and it is not the one that was read.
  if (failsAsRead && fits.length && fits.every((x) => x.amountColumn === fits[0].amountColumn && x.amountColumn !== "total") && !/[1-9]/.test(inv.discounts + inv.fees)) {
    out.push(`It also adds up if the line amounts are in the ${fits[0].amountColumn === "unitPrice" ? "unit price" : "quantity"} column${fits[0].tax === "included" ? " and the prices already include tax" : ""}. Check the column headings on the original.`);
  }
  return out;
}
