/** Pure figures behind the engagement moments. Everything is derived from the person's own saved data, on this device. */
import { D, formatMoney } from "./audit/money";
import { isOpen, paymentStatusAt, today, type Audits } from "./data/selectors";
import { isSimulated } from "./evidence";
import { caseFigures } from "./recovery";
import type { AppState, AuditFinding, Currency, Invoice, InvoiceLineItem, RuleId } from "./types";

const KIND: Record<RuleId, string> = { arithmetic: "math gap", tax: "tax gap", duplicate_invoice: "duplicate bill", duplicate_line: "duplicate", dates: "date issue", price_history: "price rise", contract_rate: "above agreed rate", unexpected_fee: "unexpected fee" };

/** "+€26.64 duplicate": the exact amount at risk and what kind of gap it is. */
export function deltaLabel(f: AuditFinding, currency: Currency): string {
  const v = D(f.amountAtRisk);
  return v.gt(0) ? `+${formatMoney(v.toFixed(2), currency)} ${KIND[f.ruleId]}` : KIND[f.ruleId];
}

export function findingsForLine(line: InvoiceLineItem, findings: AuditFinding[]): AuditFinding[] {
  const id = new RegExp(`${line.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9])`);
  return findings.filter((f) => !f.informational && (id.test(f.id) || (f.ruleId === "unexpected_fee" && !!f.evidence[0]?.includes(line.description))));
}

/** Rows for the scan sweep: each line with its flags, plus findings that belong to the bill as a whole. */
export function scanRows(inv: Invoice, findings: AuditFinding[]) {
  const used = new Set<string>();
  const lines = inv.lineItems.map((line) => { const hits = findingsForLine(line, findings); hits.forEach((f) => used.add(f.id)); return { line, hits }; });
  return { lines, whole: findings.filter((f) => !f.informational && !used.has(f.id)) };
}

const bills = (s: AppState) => s.invoices.filter((i) => !i.isCredit && !isSimulated(i));

export interface AuditHealth { total: number; clean: number; score: number | null; streak: number; lateSurprises: number; openFindings: number }
export function auditHealth(state: AppState, audits: Audits, asOf = today()): AuditHealth {
  const rows = bills(state).map((i) => ({ i, open: (audits[i.id]?.findings ?? []).filter((f) => isOpen(state, f, audits)).length, audited: !!audits[i.id] }))
    .sort((a, b) => b.i.date.localeCompare(a.i.date) || b.i.createdAt - a.i.createdAt);
  const ok = (r: (typeof rows)[number]) => r.audited && r.open === 0;
  const clean = rows.filter(ok).length;
  const broken = rows.findIndex((r) => !ok(r));
  return {
    total: rows.length, clean, score: rows.length ? Math.floor((clean / rows.length) * 100) : null,
    streak: broken === -1 ? rows.length : broken,
    lateSurprises: rows.filter((r) => r.open > 0 && paymentStatusAt(r.i, asOf) === "overdue").length,
    openFindings: rows.reduce((a, r) => a + r.open, 0),
  };
}

/** Money Overbill caught: findings the person confirmed or opened a case on, plus cases they added by hand. One currency, never converted. */
export function caughtTotal(state: AppState, audits: Audits, currency: Currency) {
  const cases = state.recovery.filter((r) => r.currency === currency && r.status !== "dismissed");
  const tracked = new Set(state.recovery.map((r) => r.findingId).filter(Boolean));
  let sum = cases.reduce((a, r) => a.plus(caseFigures(r).claimed), D(0));
  for (const i of bills(state).filter((x) => x.currency === currency)) {
    const mine = (audits[i.id]?.findings ?? []).filter((f) => state.decisions[f.id] === "confirmed" && !tracked.has(f.id));
    const v = mine.reduce((a, f) => a.plus(f.amountAtRisk), D(0));
    sum = sum.plus(v.gt(i.total) ? D(i.total) : v); // overlapping findings never exceed the bill
  }
  return sum;
}

/** "≈ 3 usual Acme bills": compares an amount with the median of the person's own repeating bills. Null when nothing fits. */
export function equivalent(state: AppState, amount: number, currency: Currency): string | null {
  const by = new Map<string, Invoice[]>();
  for (const i of bills(state)) if (i.currency === currency) by.set(i.vendorId, [...(by.get(i.vendorId) ?? []), i]);
  const options = [...by.values()].filter((l) => l.length >= 2).map((l) => {
    const t = l.map((i) => Number(i.total)).sort((a, b) => a - b);
    const mid = (t[Math.floor((t.length - 1) / 2)] + t[Math.ceil((t.length - 1) / 2)]) / 2;
    return { name: l[0].vendorName, n: mid > 0 ? Math.floor(amount / mid) : 0 };
  }).filter((o) => o.n >= 1).sort((a, b) => a.n - b.n || a.name.localeCompare(b.name));
  const best = options[0];
  return best ? `≈ ${best.n} usual ${best.name} bill${best.n === 1 ? "" : "s"}` : null;
}

/** Findings still waiting for a first decision: open, not confirmed, no case yet, not snoozed. */
export function triageable(state: AppState, f: AuditFinding, snoozed: Record<string, string>, asOf = today()): boolean {
  return (state.decisions[f.id] ?? "open") === "open" && !state.recovery.some((r) => r.findingId === f.id) && !((snoozed[f.id] ?? "") > asOf)
    && !Object.entries(state.triage ?? {}).some(([id, t]) => t.status === "snoozed" && (t.until ?? "") > asOf && f.id.startsWith(`${id}:`));
}
