import { auditInvoice } from "../../audit/engine";
import type { AuditContext } from "../../audit/types";
import type { Invoice, InvoiceLineItem } from "../../types";
import { centsToString, toCents } from "./core";
import { copulaScore } from "./copula";
import { particleFilter } from "./filters";
import { features, historyOf } from "./inputs";
import { findCycle } from "./spectral";

export interface AttackResult { id: string; label: string; injectedCents: number; caughtBy: string[] }

/** Adds `lines` and keeps subtotal, tax and total consistent, so only the disguise itself can give the attack away. */
function inject(inv: Invoice, lines: [string, number][], taxExtraCents = 0): Invoice {
  const added: InvoiceLineItem[] = lines.map(([description, cents], n) => ({ id: `rt${n}`, description, quantity: "1", unitPrice: centsToString(cents), total: centsToString(cents), kind: "item", ...(inv.taxRate !== undefined ? { taxRate: inv.taxRate } : {}) }));
  const extra = lines.reduce((a, [, c]) => a + c, 0), tax = Math.round((extra * Number(inv.taxRate ?? 0)) / 100) + taxExtraCents;
  return { ...inv, lineItems: [...inv.lineItems, ...added], subtotal: centsToString(toCents(inv.subtotal) + extra), taxAmount: centsToString(toCents(inv.taxAmount) + tax), total: centsToString(toCents(inv.total) + extra + tax) };
}

/** Synthetic evasion attempts on a copy of this bill. Nothing is saved. A miss is reported as a miss. */
export function redTeam(inv: Invoice, ctx: AuditContext): AttackResult[] {
  const history = historyOf(inv, ctx.invoices);
  const total = toCents(inv.total), d = Math.max(500, Math.round(total / 10)), half = Math.floor(d / 2);
  const base = Math.max(0, toCents(inv.subtotal) - toCents(inv.discounts));
  const attacks: { id: string; label: string; inv: Invoice; history?: Invoice[] }[] = [
    { id: "split", label: "Split billing: one overcharge as two small lines", inv: inject(inv, [["Service component A", half], ["Service component B", d - half]]) },
    { id: "disguise", label: "Fee disguised as an ordinary item", inv: inject(inv, [["Platform enablement", d]]) },
    { id: "tax-hop", label: "Tax band hop: tax charged one point higher", inv: inject(inv, [], Math.max(1, Math.round(base / 100))) },
    { id: "penny", label: "Tax nudged by one cent", inv: inject(inv, [], 1) },
  ];
  const run = (i: Invoice, all: Invoice[]) => auditInvoice(i, { ...ctx, invoices: all });
  const clean = new Map(run(inv, ctx.invoices).findings.map((f) => [f.id, f.amountAtRisk]));
  const detectors = (a: Invoice, past: Invoice[]) => {
    const pf = particleFilter(past.map((i) => toCents(i.total)), toCents(a.total), undefined, a.id);
    const cp = copulaScore(past.map(features), features(a));
    const cy = findCycle([...past, a].map((i) => toCents(i.total)));
    return { filter: !!pf && pf.excessOverP95Cents > 0, copula: !!cp && cp.pValue < 0.01, cycle: !!cy && cy.hitsLatest };
  };
  const before = detectors(inv, history);
  const results = attacks.map((a): AttackResult => {
    const rules = run(a.inv, ctx.invoices).findings.filter((f) => !f.informational && clean.get(f.id) !== f.amountAtRisk).map((f) => f.ruleId);
    const now = detectors(a.inv, history);
    const extra = ([["filter", "particle filter"], ["copula", "copula"], ["cycle", "cycle"]] as const).filter(([k]) => now[k] && !before[k]).map(([, l]) => l);
    return { id: a.id, label: a.label, injectedCents: toCents(a.inv.total) - total, caughtBy: [...new Set<string>([...rules, ...extra])] };
  });
  if (history.length >= 8) {
    const series = [...history, inv];
    const rigged = series.map((i, n) => ((series.length - 1 - n) % 3 === 0 ? inject(i, [["Periodic adjustment", d]]) : i));
    const target = rigged[rigged.length - 1], past = rigged.slice(0, -1);
    const rules = run(target, [...ctx.invoices.filter((i) => !series.some((s) => s.id === i.id)), ...rigged]).findings.filter((f) => !f.informational && clean.get(f.id) !== f.amountAtRisk).map((f) => f.ruleId);
    const caught = detectors(target, past).cycle ? ["cycle"] : [];
    results.push({ id: "periodic", label: "Every third bill inflated", injectedCents: toCents(target.total) - total, caughtBy: [...new Set<string>([...rules, ...caught])] });
  }
  return results;
}
