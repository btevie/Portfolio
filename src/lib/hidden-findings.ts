import { D, type Decimal } from "./audit/money";
import { isSevereCatch } from "./catch-kinds";
import { findingsForLine } from "./engagement";
import { orderByAuthority } from "./forensic/precedence";
import type { AuditFinding, Confidence, Invoice, InvoiceLineItem } from "./types";

/**
 * Reading of findings the audit already produced, for display only: which ones are buried in the detail rather than in the headline total,
 * the plain reason a line looks off, and what the bill was checked against. Nothing here finds a new problem or changes an amount.
 * Money is compared as exact integers (ten-thousandths of a currency unit × confidence permille), never as floats.
 */

export type TrapKind = "quantity" | "rounding" | "fee" | "sign" | "repeat";
export interface Trap { kind: TrapKind; label: string; reason: string }
export type RefKind = "prior" | "estimate" | "eob" | "contract";

export const TRAP_META: Record<TrapKind, Trap> = {
  quantity: { kind: "quantity", label: "Quantity or unit off", reason: "Quantity, unit or hours don't match the price or the line total." },
  rounding: { kind: "rounding", label: "Rounding drift", reason: "Tiny roundings all lean the same way and add up to real money." },
  fee: { kind: "fee", label: "Tucked-in fee", reason: "A charge sits inside the line detail that earlier bills didn't show." },
  sign: { kind: "sign", label: "Credit or sign off", reason: "A credit, refund or payment that should lower the bill is missing or has the wrong sign." },
  repeat: { kind: "repeat", label: "Repeated line", reason: "The same or a near-identical line is charged more than once." },
};

export const REF_LABEL: Record<RefKind, string> = { prior: "vs. prior bill", estimate: "vs. estimate", eob: "vs. EOB", contract: "vs. contract" };
export const REF_TITLE: Record<RefKind, string> = {
  prior: "Checked against this vendor's earlier bills.", estimate: "Checked against the estimate you were given.",
  eob: "Checked against the insurer's explanation of benefits.", contract: "Checked against a contract rate you entered.",
};
const REF_ORDER: RefKind[] = ["contract", "estimate", "eob", "prior"]; // display order for a bill-wide list; per finding the order follows `PRECEDENCE`

/** What comes after "<invoiceId>:" in a finding id: the rule plus its key. */
const keyOf = (f: Pick<AuditFinding, "id" | "invoiceId">) => (f.id.startsWith(`${f.invoiceId}:`) ? f.id.slice(f.invoiceId.length + 1) : f.id);

/** The bill's own headline figures. They are the first thing anyone checks, so they are not "hidden". */
const HEADLINE = /^(arithmetic:)?(subtotal|total|fees|no-breakdown)$|^price_history:(increase|cap)$|^duplicate_invoice:exact-|^dates:(invalid|future|due-before-date|sequence)$|expected-amount/;
const LINE_SCOPED = /(^|[:-])(line|trap|units|supply|panel|addon|tel|fake-was|shrink-line|tfidf-novel|pvm-tukey|forensic-round|fx-fee|late-fee|minspend|surcharge|proration|partial-period|overlap|tier|rate|similar)-/;

const TRAP_RULES: [TrapKind, RegExp][] = [
  ["sign", /fake-credit|credit-unapplied|uncredited-insurer|writeoff/],
  ["rounding", /binomial-rounding|forensic-round/],
  ["quantity", /arithmetic:line-|(^|[:-])units-|meter-units|tou-units|shrink-line|(^|[:-])time-/],
  ["repeat", /salami|similar-|med-dup|(^|[:-])duplicate-|duplicate_line|panel-|cross-dup/],
  ["fee", /trap-|fx-fee|late-fee|surcharge|minspend|addon|kredietbeperking|facility-fee|supply-|fake-was|proration|partial-period|overlap-/],
];
const REF_RULES: [RefKind, RegExp][] = [
  ["estimate", /estimate-/],
  ["eob", /eob|med-balance|uncredited-insurer|writeoff/],
  ["prior", /price_history|duplicate_invoice|cpi-excess|cusum|step-shift|rate-drift|rate-change|terms-change|promo|surcharge-growth|rate-creep|forensic-zscore|holt|ols-ci95|pvm-tukey|tfidf-novel|quant-mad|regime-|short-cycle|period-overlap|reused|renumbered|revision|iban-swap|shrink-line/],
  ["contract", /contract_rate/],
];

export function trapOf(f: Pick<AuditFinding, "id" | "invoiceId" | "ruleId">): Trap | null {
  const k = `${f.ruleId}:${keyOf(f)}`;
  for (const [kind, re] of TRAP_RULES) if (re.test(k)) return TRAP_META[kind];
  return f.ruleId === "unexpected_fee" ? TRAP_META.fee : null;
}

export function refsOf(f: Pick<AuditFinding, "id" | "invoiceId" | "ruleId">): RefKind[] {
  const k = `${f.ruleId}:${keyOf(f)}`;
  const out = new Set<RefKind>();
  for (const [kind, re] of REF_RULES) if (re.test(k)) out.add(kind);
  return orderByAuthority(f, REF_ORDER.filter((r) => out.has(r)));
}

/** True for a finding that is buried in line detail, a footnote-sized fee or another document, not in the bill's headline total. */
export function isHidden(f: AuditFinding): boolean {
  if (f.informational) return false;
  const k = `${f.ruleId}:${keyOf(f)}`;
  if (HEADLINE.test(k) || HEADLINE.test(keyOf(f))) return false;
  return trapOf(f) !== null || refsOf(f).length > 0 || LINE_SCOPED.test(keyOf(f));
}

/* ---------- exact impact ---------- */

const SCALE = 10_000; // ten-thousandths of a currency unit
const PERMILLE: Record<Confidence, number> = { high: 1000, medium: 600, low: 300 };
/** A whole number (arbitrary precision, so exact): the amount in ten-thousandths of a unit. */
export const toScaled = (amount: string): Decimal => D(amount || "0").abs().times(SCALE).round();
/** Amount at stake × how sure the rule is, as an exact integer. Same ordering as the Findings queue score. */
export const impactOf = (f: Pick<AuditFinding, "amountAtRisk" | "confidence">): Decimal => toScaled(f.amountAtRisk).times(PERMILLE[f.confidence]);

/** Biggest, most certain first; ties by amount, then id, so the order never depends on input order. */
export function byImpact(a: AuditFinding, b: AuditFinding): number {
  const d = impactOf(b).comparedTo(impactOf(a));
  if (d !== 0) return d;
  const m = toScaled(b.amountAtRisk).comparedTo(toScaled(a.amountAtRisk));
  if (m !== 0) return m;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/* ---------- bill cards and rows ---------- */

export interface HiddenItem { id: string; title: string; amountAtRisk: string; trap: Trap | null; refs: RefKind[] }
export interface HiddenSummary {
  count: number; /** Exact decimal string: sum of amounts at stake of the hidden findings. */ amount: string;
  /** The few that matter most, in impact order. */ preview: HiddenItem[]; /** How many more are behind the preview. */ more: number;
}
export const PREVIEW_LIMIT = 3;

export function hiddenSummary(findings: readonly AuditFinding[], limit = PREVIEW_LIMIT): HiddenSummary | null {
  const hidden = findings.filter(isHidden).sort(byImpact);
  if (!hidden.length) return null;
  const amount = hidden.reduce((s: Decimal, f) => s.plus(toScaled(f.amountAtRisk)), D(0)).div(SCALE).toFixed(2);
  const item = (f: AuditFinding): HiddenItem => ({ id: f.id, title: f.title, amountAtRisk: f.amountAtRisk, trap: trapOf(f), refs: refsOf(f) });
  return { count: hidden.length, amount, preview: hidden.slice(0, limit).map(item), more: Math.max(0, hidden.length - limit) };
}

/* ---------- inside the line items ---------- */

export interface LineCue { trap: Trap | null; refs: RefKind[]; findingIds: string[] }
/** Per flagged line: the plain reason and what it was checked against. A line with nothing quiet about it gets no entry. */
export function lineCues(inv: Pick<Invoice, "lineItems">, findings: readonly AuditFinding[]): Record<string, LineCue> {
  const out: Record<string, LineCue> = {};
  const open = [...findings];
  for (const line of inv.lineItems as InvoiceLineItem[]) {
    const hits = findingsForLine(line, open).sort(byImpact);
    if (!hits.length) continue;
    const refs = new Set<RefKind>();
    hits.forEach((f) => refsOf(f).forEach((r) => refs.add(r)));
    const trap = hits.map(trapOf).find(Boolean) ?? null;
    if (!trap && !refs.size) continue;
    out[line.id] = { trap, refs: REF_ORDER.filter((r) => refs.has(r)), findingIds: hits.map((f) => f.id) };
  }
  return out;
}

/* ---------- scan cues in the queue ---------- */

export type ScanTier = "top" | "standard" | "quiet";
/** A finding holding a fifth or more of its list's weighted money is "top"; a changed payee account or severe price rise is always top; no money and no severity is "quiet". */
export const TOP_SHARE = 5;

export function scanTiers(items: readonly { id: string; finding: AuditFinding }[]): Map<string, ScanTier> {
  const total = items.reduce((s: Decimal, i) => s.plus(impactOf(i.finding)), D(0));
  const out = new Map<string, ScanTier>();
  for (const { id, finding: f } of items) {
    const w = impactOf(f);
    out.set(id, isSevereCatch(f) || (w.gt(0) && w.times(TOP_SHARE).gte(total)) ? "top" : w.isZero() ? "quiet" : "standard");
  }
  return out;
}
