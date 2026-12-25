/**
 * What must be closed before a bill may read as clean: credit notes linked to it are used up, and no statement covering it fails
 * to add up or to carry on from the one before. Whole minor units, with the allowance stated here: none.
 */
import { creditPosition } from "./credits";
import { fromMinor, toMinor } from "./engine/minor";
import { movement } from "./recon/statement-integrity";
import type { Statement } from "./recon/reconcile";
import type { AppState, Invoice } from "./types";

export const CLOSURE_TOLERANCE_MINOR = BigInt(0);
// The statement store hands itself over here: the audit worker loads this file and must not load browser storage with it.
let source: () => readonly Statement[] | undefined = () => undefined;
export const setStatementSource = (f: typeof source) => { source = f; };
export const savedStatements = () => source() ?? [];
const off = (n: bigint) => (n < BigInt(0) ? -n : n) > CLOSURE_TOLERANCE_MINOR;
const span = (s: Statement) => { const d = s.lines.map((l) => l.date).sort(); return { first: d[0] ?? "", last: d.at(-1) ?? "" }; };

const linked = new WeakMap<AppState["credits"], Map<string, string[]>>();
function creditsFor(state: Pick<AppState, "credits">, invoiceId: string): string[] {
  let map = linked.get(state.credits);
  if (!map) {
    linked.set(state.credits, (map = new Map()));
    for (const c of state.credits) if (c.relatedInvoiceId) map.set(c.relatedInvoiceId, [...(map.get(c.relatedInvoiceId) ?? []), c.creditId]);
  }
  return map.get(invoiceId) ?? [];
}

/** Reasons in plain words; empty when nothing is left open. Sample bills are not judged. */
export function closureBlocks(state: Pick<AppState, "invoices" | "credits">, inv: Invoice, statements: readonly Statement[] = []): string[] {
  if (inv.source !== "upload" || inv.isCredit || inv.voided) return [];
  const out: string[] = [];
  for (const id of creditsFor(state, inv.id)) {
    const credit = state.invoices.find((i) => i.id === id && i.isCredit && !i.voided);
    if (!credit) continue;
    const p = creditPosition(state, credit);
    if (p.related?.id === inv.id && off(toMinor(p.remaining.toFixed(2), inv.currency))) out.push(`Credit note ${credit.number || credit.date} linked to this bill still has ${p.remaining.toFixed(2)} ${inv.currency} not confirmed applied or refunded.`);
  }
  if (!statements.length) return out;
  const chain = statements.filter((s) => s.vendorId === inv.vendorId && s.currency === inv.currency && s.lines.length).sort((a, b) => span(a).last.localeCompare(span(b).last));
  for (const [n, s] of chain.entries()) {
    const { first, last } = span(s);
    if (inv.date < first || inv.date > last) continue;
    const m = (v: string) => toMinor(v, s.currency);
    if (s.opening !== undefined && s.closing !== undefined) {
      const diff = m(s.closing) - (m(s.opening) + movement(s));
      if (off(diff)) out.push(`Statement "${s.label}" does not add up: it is off by ${fromMinor(diff, s.currency)} ${s.currency}.`);
    }
    const before = chain[n - 1];
    if (before?.closing !== undefined && s.opening !== undefined && off(m(s.opening) - m(before.closing))) out.push(`Statement "${s.label}" does not open where "${before.label}" closed.`);
  }
  return out;
}
