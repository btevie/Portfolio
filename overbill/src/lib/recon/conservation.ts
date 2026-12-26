/**
 * Do a bill's printed figures fit together? Every figure is a fact, every sum on the bill is a rule, all in integer minor units.
 * When no values can satisfy both, the smallest sets of facts and rules that clash are named (minimal unsatisfiable subsets),
 * so the person knows which few figures to compare with the original. A diagnostic only: it changes nothing and claims no money.
 *
 * The rules form a tree (lines feed the subtotal and fees, which feed the total), so tightening ranges until nothing moves
 * decides feasibility exactly. No search and no floating point.
 */
import { isTaxInclusive, roundingAllowance } from "../audit/rules/util";
import { residualOf } from "../audit/verified";
import { fromMinor, mulMinor, toMinor } from "../engine/minor";
import { retentionInTotal } from "../engine/retention";
import { realBills } from "../parity/bills";
import type { Invoice } from "../types";
import { make, type ReconFinding } from "./common";

/** Minor units of rounding forgiven on a line's quantity × price, on a sum of lines, and on the total. */
export const LINE_TOL = BigInt(1), SUM_TOL = BigInt(1), TOTAL_TOL = BigInt(1);
export const MAX_LINES = 300, MAX_CONFLICTS = 3;
/** A long bill has hundreds of members in one clash; only this many are tried when looking for a second and third. */
const MAX_RETRIES = 8;

/** `fact`: the variable lies in [lo, hi]. `rule`: Σ coefficient × variable lies in [-tol, tol]. */
export type Constraint =
  | { id: string; label: string; v: string; lo: bigint; hi: bigint }
  | { id: string; label: string; terms: [string, 1 | -1][]; tol: bigint };

type Range = [bigint | null, bigint | null];

export function feasible(constraints: readonly Constraint[]): boolean {
  const ranges = new Map<string, Range>();
  const of = (v: string): Range => ranges.get(v) ?? (ranges.set(v, [null, null]), ranges.get(v)!);
  let moved = false;
  const narrow = (v: string, lo: bigint | null, hi: bigint | null): boolean => {
    const r = of(v);
    if (lo !== null && (r[0] === null || lo > r[0])) { r[0] = lo; moved = true; }
    if (hi !== null && (r[1] === null || hi < r[1])) { r[1] = hi; moved = true; }
    return r[0] === null || r[1] === null || r[0] <= r[1];
  };
  for (const c of constraints) if ("v" in c && !narrow(c.v, c.lo, c.hi)) return false;
  const rules = constraints.filter((c): c is Extract<Constraint, { terms: unknown }> => "terms" in c);
  // A tree settles in a few passes; the cap only bounds a malformed input.
  for (let pass = 0; pass < 32; pass++) {
    moved = false;
    for (const c of rules) {
      // Ends of each term's range; `open` counts the unbounded ones so the sum of the others is found once, not per term.
      const lows: (bigint | null)[] = [], highs: (bigint | null)[] = [];
      let lowSum = BigInt(0), highSum = BigInt(0), lowOpen = 0, highOpen = 0;
      for (const [v, k] of c.terms) {
        const [a, b] = of(v);
        const lo = k === 1 ? a : b === null ? null : -b, hi = k === 1 ? b : a === null ? null : -a;
        lows.push(lo); highs.push(hi);
        if (lo === null) lowOpen++; else lowSum += lo;
        if (hi === null) highOpen++; else highSum += hi;
      }
      for (let i = 0; i < c.terms.length; i++) {
        const [v, k] = c.terms[i], l = lows[i], h = highs[i];
        const restLo = lowOpen === (l === null ? 1 : 0) ? lowSum - (l ?? BigInt(0)) : null;
        const restHi = highOpen === (h === null ? 1 : 0) ? highSum - (h ?? BigInt(0)) : null;
        const lo = restHi === null ? null : -c.tol - restHi, hi = restLo === null ? null : c.tol - restLo; // bounds on k × v
        if (!narrow(v, k === 1 ? lo : hi === null ? null : -hi, k === 1 ? hi : lo === null ? null : -lo)) return false;
      }
    }
    if (!moved) break;
  }
  return true;
}

/** One minimal clash: drop each constraint in turn and keep only those without which the rest would fit. */
function shrink(constraints: Constraint[]): Constraint[] {
  let core = constraints;
  for (const c of constraints) {
    const without = core.filter((x) => x !== c);
    if (!feasible(without)) core = without;
  }
  return core;
}

/** Up to `max` different minimal clashes, each found by leaving out one member of an earlier one. Empty when everything fits. */
export function minimalConflicts(constraints: Constraint[], max = MAX_CONFLICTS): Constraint[][] {
  if (feasible(constraints)) return [];
  const found = [shrink(constraints)], seen = new Set([found[0].map((c) => c.id).join("|")]);
  let tries = 0;
  for (let i = 0; i < found.length && found.length < max; i++) {
    for (const drop of [...found[i]].sort((a, b) => Number("v" in a) - Number("v" in b))) {
      if (found.length >= max || tries++ >= MAX_RETRIES) break;
      const rest = constraints.filter((c) => c !== drop);
      if (feasible(rest)) continue;
      const next = shrink(rest), key = next.map((c) => c.id).join("|");
      if (!seen.has(key)) { seen.add(key); found.push(next); }
    }
  }
  return found;
}

export function billConstraints(inv: Invoice): Constraint[] | null {
  if (!inv.lineItems.length || inv.lineItems.length > MAX_LINES) return null;
  const cur = inv.currency, m = (v: string) => toMinor(v || "0", cur), show = (n: bigint) => fromMinor(n, cur), ZERO = BigInt(0);
  const out: Constraint[] = [];
  const fact = (id: string, label: string, v: string, value: bigint, tol = ZERO) => out.push({ id, label: `${label} ${show(value)}`, v, lo: value - tol, hi: value + tol });
  const items: string[] = [], fees: string[] = [];
  inv.lineItems.forEach((l, i) => {
    const v = `line${i}`;
    (l.kind === "fee" ? fees : items).push(v);
    // Computed before printed: a clash is shrunk from the front, so it names a printed total rather than a product where either would do.
    // A line with no quantity or price makes no claim about its total.
    if (l.quantity.trim() && l.unitPrice.trim()) fact(`q${i}`, `line ${i + 1} quantity × price`, v, mulMinor(l.quantity, l.unitPrice, cur), LINE_TOL);
    fact(`t${i}`, `line ${i + 1} total`, v, m(l.total));
  });
  const inclusive = isTaxInclusive(inv, roundingAllowance("0.02", cur));
  const rule = (id: string, label: string, terms: [string, 1 | -1][], tol: bigint) => out.push({ id, label, terms, tol });
  rule("sum", "the lines add up to the subtotal", [["sub", -1], ...items.map((v): [string, 1] => [v, 1])], SUM_TOL);
  // A subtotal or fee figure of zero beside real lines was not printed; it is not a claim to test.
  if (!inclusive && (m(inv.subtotal) !== ZERO || !items.length)) fact("sub", "subtotal", "sub", m(inv.subtotal));
  if (fees.length) rule("feesum", "the fee lines add up to the fees", [["fees", -1], ...fees.map((v): [string, 1] => [v, 1])], SUM_TOL);
  if (!fees.length || m(inv.fees) !== ZERO) fact("fees", "fees", "fees", m(inv.fees));
  fact("disc", "discounts", "disc", m(inv.discounts));
  fact("tax", "tax", "tax", m(inv.taxAmount));
  fact("held", "retention held back", "held", retentionInTotal(inv));
  fact("total", "total", "total", m(inv.total));
  rule("foot", inclusive ? "subtotal − discounts + fees = total (tax included in prices)" : "subtotal − discounts + fees + tax = total",
    [["total", -1], ["sub", 1], ["disc", -1], ["fees", 1], ["held", -1], ...(inclusive ? [] : [["tax", 1] as [string, 1]])], TOTAL_TOL);
  return out;
}

export function conservationFindings(invoices: Invoice[]): ReconFinding[] {
  return realBills(invoices).flatMap((inv) => {
    // You checked these figures against the bill: they are not asked about again until one of them changes.
    if (inv.figuresConfirmed && inv.figuresConfirmed === residualOf(inv)?.stamp) return [];
    const cs = billConstraints(inv);
    const conflicts = cs ? minimalConflicts(cs) : [];
    if (!conflicts.length) return [];
    const sets = conflicts.map((c) => c.map((x) => x.label).join(" · "));
    return [make(inv, { key: inv.id, kind: "figures_conflict", severity: "medium", title: `Needs review: figures on ${inv.number} cannot all be right`,
      detail: `No values fit all of these together: ${sets[0]}.`, expected: "Lines, subtotal and total that agree", actual: `${conflicts.length} clashing set${conflicts.length === 1 ? "" : "s"}`, amount: "0.00",
      evidence: sets.map((s, i) => `Set ${i + 1}: ${s}`), uncertainty: "A figure may have been misread, or the bill may carry a line, rounding entry or deposit that was not captured." })];
  });
}
