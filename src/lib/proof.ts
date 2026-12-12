import { D, Decimal, formatMoney, round2 } from "./audit/money";
import { isCurrency } from "./currencies";
import { findingBasis } from "./evidence";
import type { AuditFinding, Invoice } from "./types";

/** One line of the working behind a flagged amount. */
export interface ProofRow { label: string; value: string; role: "input" | "step" | "result" }
export interface FindingProof {
  /** The formula in words and symbols, with this finding's numbers in it. */
  formula: string;
  rows: ProofRow[];
  /** Expected, actual and difference agree to the cent. Null when the figures are not plain amounts (a rate, a date). */
  reconciles: boolean | null;
  /** How the amount at stake relates to the plain difference. */
  atStakeNote: string;
  /** What the figures rest on: exact arithmetic, a contract rate you entered, or an estimate. */
  basis: string;
  evidence: string[];
}

/** A plain amount in a finding's text ("€1,234.50", "-$5.00"), exactly, or null for anything else (a percentage, a date, a range). */
export function amountOf(text: string): Decimal | null {
  const m = /^([-−+])?\s*([^\d\s.,+\-−%]{0,4})\s*([-−])?\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/.exec(text.trim());
  if (!m) return null;
  // The prefix is a currency sign or a currency code: "May 10" is a date, not ten of anything.
  if (/[A-Za-z]/.test(m[2]) && !(m[2].length === 3 && isCurrency(m[2].toUpperCase()))) return null;
  m.splice(2, 1);
  const n = D(`${m[3].replace(/,/g, "")}${m[4] ?? ""}`);
  return m[1] === "-" || m[1] === "−" || m[2] ? n.neg() : n;
}

const signed = (d: Decimal, cur: string) => formatMoney(d, cur, { signed: true });

/**
 * Lays out the arithmetic behind a finding so the person can redo it: what the bill says, what it should say, the difference,
 * and how the amount at stake follows from that. Everything is recomputed here from the finding's own figures, so a mismatch
 * between the rule's working and its headline would show up as `reconciles: false` instead of being hidden.
 */
export function proofFor(f: AuditFinding, inv: Pick<Invoice, "currency" | "taxRate" | "lineItems">): FindingProof {
  const cur = inv.currency, basis = findingBasis(f);
  const actual = amountOf(f.actual), expected = amountOf(f.expected), stated = amountOf(f.difference);
  const atStake = D(f.amountAtRisk);
  const base = { basis: `${basis.label}: ${basis.detail}`, evidence: f.evidence };
  if (actual === null || expected === null) {
    return {
      ...base, formula: `Bill says ${f.actual}; expected ${f.expected}`, reconciles: null,
      rows: [{ label: "Bill says", value: f.actual, role: "input" }, { label: "Expected", value: f.expected, role: "input" }, ...(atStake.gt(0) ? [{ label: "At stake", value: formatMoney(atStake, cur), role: "result" as const }] : [])],
      atStakeNote: atStake.gt(0) ? "Worked out by the rule from the evidence below; these figures are not plain amounts, so there is no single subtraction to show." : "No money is implicated.",
    };
  }
  const diff = actual.minus(expected);
  const explicit = /^\s*[-−+]|[^\d\s.,]\s*[-−]/.test(f.difference); // a printed sign has to agree, not only the size
  const reconciles = stated === null ? null : explicit ? stated.minus(diff).abs().lte("0.005") : stated.abs().minus(diff.abs()).abs().lte("0.005");
  let note: string;
  if (!atStake.gt(0)) note = "No money is implicated.";
  else if (atStake.minus(diff.abs()).abs().lte("0.005")) note = "At stake equals the difference.";
  else {
    const rates = [...new Set([inv.taxRate, ...inv.lineItems.map((l) => l.taxRate)].filter((r): r is string => !!r))];
    const hit = rates.find((r) => round2(diff.abs().times(D(100).plus(D(r))).div(100)).minus(atStake).abs().lt("0.005"));
    note = hit ? `At stake is the difference plus ${hit}% tax: ${formatMoney(diff.abs(), cur)} × ${D(100).plus(D(hit)).div(100).toString()} = ${formatMoney(atStake, cur)}.`
      : `At stake (${formatMoney(atStake, cur)}) is not the plain difference (${formatMoney(diff.abs(), cur)}): the rule scaled it by quantity, days or an earlier baseline. The evidence below shows how.`;
  }
  return {
    ...base, reconciles, atStakeNote: note,
    formula: `${f.actual} − ${f.expected} = ${signed(diff, cur)}`,
    rows: [
      { label: "Bill says", value: f.actual, role: "input" }, { label: "Should be", value: f.expected, role: "input" },
      { label: "Difference", value: signed(diff, cur), role: "step" },
      ...(atStake.gt(0) ? [{ label: "At stake", value: formatMoney(atStake, cur), role: "result" as const }] : []),
    ],
  };
}

/** "Expected … vs. Billed … = Variance …" for one finding. Without two plain amounts there is nothing to subtract, so no variance is claimed. */
export function varianceLine(f: AuditFinding, inv: Pick<Invoice, "currency">): string {
  const actual = amountOf(f.actual), expected = amountOf(f.expected);
  const head = `Expected ${f.expected} vs. Billed ${f.actual}`;
  return actual === null || expected === null ? head : `${head} = Variance ${signed(actual.minus(expected), inv.currency)}`;
}

/** The whole working as plain text, one fact per line, for pasting into an email or a note. */
export function proofText(f: AuditFinding, inv: Pick<Invoice, "currency" | "taxRate" | "lineItems" | "vendorName" | "number">): string {
  const p = proofFor(f, inv);
  return [
    `${inv.vendorName} ${inv.number}: ${f.title}`,
    varianceLine(f, inv),
    ...p.rows.filter((r) => r.role === "result").map((r) => `${r.label}: ${r.value}`),
    p.atStakeNote,
    ...(p.reconciles === false ? ["Warning: the stated difference does not match this subtraction."] : []),
    p.basis,
  ].join("\n");
}
