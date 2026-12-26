/**
 * When a bill does not add up, the single changes that would close it to exactly 0 cents, ranked and explained. They are suggestions for
 * the person to check against the paper: nothing here changes the bill, and nothing calls this and applies the answer.
 */
import { fromMinor, mulMinor, toMinor } from "../engine/minor";
import { residualOf } from "../audit/verified";
import { variants } from "./ocr-arithmetic";
import { CREDIT_OR_ADJUSTMENT } from "./two-pass";
import type { Currency } from "../types";

export type RepairKind = "sign_flip" | "ocr_lookalike" | "tax_mode";
export interface RepairCandidate {
  kind: RepairKind;
  /** 1-based line, when the change is to one line. */
  line?: number;
  field: "total" | "taxAmount" | "lineTotal";
  from: string;
  to: string;
  /** 0 to 1. A ranking weight from how much else on the bill agrees, not a probability. */
  score: number;
  explanation: string;
}

export interface RepairInput {
  lines: readonly { description: string; quantity: string; unitPrice: string; total: string; kind?: string }[];
  currency: Currency;
  discounts: string;
  fees: string;
  taxAmount: string;
  taxRate?: string;
  total: string;
}

/** Each candidate re-adds the whole bill, so a very long one is left to the person. */
const MAX_LINES = 100;
const PLAIN = /^-?\d{1,12}(\.\d{1,6})?$/;
const closes = (b: RepairInput): boolean => residualOf({ ...b, lineItems: b.lines })?.residualMinor === BigInt(0);
/** The same figure with one look-alike digit or a lost point put back, keeping its sign. */
const lookalikes = (v: string) => variants(v.replace(/^-/, "")).map((x) => (v.startsWith("-") ? `-${x}` : x)).filter((x) => PLAIN.test(x));

export function repairCandidates(bill: RepairInput, max = 5): RepairCandidate[] {
  const cur = bill.currency;
  if (bill.lines.length > MAX_LINES || ![bill.total, bill.taxAmount || "0", bill.discounts || "0", bill.fees || "0", ...bill.lines.map((l) => l.total)].every((v) => PLAIN.test(v)) || !bill.lines.length || closes(bill)) return [];
  const out: RepairCandidate[] = [];
  const offer = (next: RepairInput, c: RepairCandidate) => { if (closes(next)) out.push(c); };
  const money = (v: bigint) => fromMinor(v, cur);
  const withLine = (i: number, total: string): RepairInput => ({ ...bill, lines: bill.lines.map((l, n) => (n === i ? { ...l, total } : l)) });
  const agrees = (i: number, total: string) => { try { return mulMinor(bill.lines[i].quantity, bill.lines[i].unitPrice, cur) === toMinor(total, cur); } catch { return false; } };

  bill.lines.forEach((l, i) => {
    const name = `Line ${i + 1} "${l.description.slice(0, 60)}"`;
    if (CREDIT_OR_ADJUSTMENT.test(l.description)) {
      const to = money(-toMinor(l.total, cur));
      offer(withLine(i, to), { kind: "sign_flip", line: i + 1, field: "lineTotal", from: l.total, to, score: 0.9, explanation: `${name} is a credit or adjustment: as ${to} and not ${l.total}, the bill adds up.` });
    }
    // A line whose own quantity and price already give its total is unlikely to be the misread one; one they contradict is.
    const selfConsistent = agrees(i, l.total);
    for (const to of lookalikes(l.total)) {
      const corroborated = !selfConsistent && agrees(i, to);
      offer(withLine(i, to), { kind: "ocr_lookalike", line: i + 1, field: "lineTotal", from: l.total, to, score: corroborated ? 0.95 : selfConsistent ? 0.25 : 0.6,
        explanation: `${name} may read ${to}, not ${l.total}${corroborated ? ": its quantity times price gives that figure too" : ": one look-alike digit or a lost point"}.` });
    }
  });
  for (const to of lookalikes(bill.total)) offer({ ...bill, total: to }, { kind: "ocr_lookalike", field: "total", from: bill.total, to, score: 0.5, explanation: `The total may read ${to}, not ${bill.total}: one look-alike digit or a lost point.` });
  const tax = bill.taxAmount || "0";
  for (const to of lookalikes(tax)) offer({ ...bill, taxAmount: to }, { kind: "ocr_lookalike", field: "taxAmount", from: tax, to, score: 0.45, explanation: `The tax may read ${to}, not ${tax}.` });

  // Prices that already hold their tax close the bill on their own (see the gate), so the one toggle left is tax on top of the lines.
  if (bill.taxRate && PLAIN.test(bill.taxRate)) {
    const residual = residualOf({ ...bill, taxAmount: "0", lineItems: bill.lines });
    const net = residual ? toMinor(residual.expected, cur) : BigInt(0);
    const [whole, frac = ""] = bill.taxRate.split(".");
    const scale = BigInt(10) ** BigInt(frac.length);
    const due = (net * BigInt(whole + frac) + BigInt(50) * scale) / (BigInt(100) * scale);
    if (due > BigInt(0) && due !== toMinor(tax, cur)) offer({ ...bill, taxAmount: money(due) }, { kind: "tax_mode", field: "taxAmount", from: tax, to: money(due), score: 0.85, explanation: `The prices look to be before tax: ${bill.taxRate}% on them is ${money(due)}, not ${tax}.` });
  }

  const seen = new Set<string>();
  return out.sort((a, b) => b.score - a.score || (a.line ?? 0) - (b.line ?? 0))
    .filter((c) => { const k = `${c.line}.${c.field}.${c.to}`; return seen.has(k) ? false : !!seen.add(k); }).slice(0, max);
}

export const repairNotes = (list: readonly RepairCandidate[]): string[] =>
  list.slice(0, 3).map((c, i) => `Needs Review, possible fix ${i + 1} of ${Math.min(list.length, 3)}: ${c.explanation} Nothing was changed.`);
