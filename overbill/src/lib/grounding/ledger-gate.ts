import { billPosition } from "../ledger/position";
import { netOpen } from "../ledger/net-open";
import type { ShortPay } from "../short-pay";
import type { AppState, Invoice } from "../types";
import { verifyDraft, type DraftCheck, type VerifiedRecord } from "./draft-verifier";
import { extractFigures } from "./figures";

/**
 * Dispute text is held to the ledger as well as to the bill. The bill and the check results say what was charged; the ledger says what has happened since:
 * what was paid, credited, disputed and is still open. A draft that says "unpaid" about a bill the ledger shows as paid, or "paid €X" with a different X,
 * is a claim the other side can disprove with one line, so it is stopped before it goes out. Pure, deterministic, exact amounts: no model, no network.
 */
export interface LedgerFacts {
  currency: string;
  /** Exact decimal strings. */
  billed: string; credited: string; paid: string; open: string; overpaid: string; disputed: string; promised: string;
  /** Credit notes applied to this bill: what a draft may cite by reference. */
  creditRefs: string[];
}

export function ledgerFacts(state: Pick<AppState, "invoices" | "credits" | "recovery">, inv: Invoice, shortPays: readonly ShortPay[] = []): LedgerFacts {
  const pos = billPosition(state, inv), net = netOpen(state, inv, shortPays);
  const refs = pos.creditIds.map((id) => state.invoices.find((i) => i.id === id)?.number).filter((n): n is string => !!n);
  return { currency: inv.currency, billed: pos.billed, credited: net.credited, paid: pos.paid, open: net.open, overpaid: pos.overpaid, disputed: pos.disputed, promised: pos.promised, creditRefs: refs };
}

/** What a draft may state about the ledger, added to the verified record the draft is checked against. */
export function ledgerRecord(base: VerifiedRecord, f: LedgerFacts): VerifiedRecord {
  return { ...base, corpus: [...base.corpus, f.billed, f.credited, f.paid, f.open, f.overpaid, f.disputed, f.promised, ...f.creditRefs], codes: [...(base.codes ?? []), ...f.creditRefs] };
}

export interface Contradiction { claim: string; ledger: string; sentence: string }
export interface DisputeGate { allowed: boolean; check: DraftCheck; contradictions: Contradiction[]; /** One plain sentence per problem, in the order to fix them. */ reasons: string[] }

const sentences = (t: string) => t.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const readings = (amount: string) => new Set(extractFigures(amount, true).flatMap((x) => (x.kind === "amount" ? x.readings : [])));
const amountsIn = (s: string) => extractFigures(s).filter((x) => x.kind === "amount" && x.money);
const isZero = (v: string) => !/[1-9]/.test(v);
/** The words after a phrase, up to the next clause break, so "we paid €100 and dispute €20" does not read €20 as a payment. */
const clauseAfter = (s: string, re: RegExp): string => { const m = re.exec(s); if (!m) return ""; return s.slice(m.index + m[0].length).split(/\b(?:and|but|while|because|although)\b|[;,]/i)[0]; };
const UNPAID = /\b(?:unpaid|not\s+(?:yet\s+|been\s+)?paid|have\s+not\s+paid|has\s+not\s+been\s+paid)\b/i;
const PAID = /\b(?:(?:we|i)\s+(?:have\s+)?paid|was\s+paid|(?:has|have)\s+been\s+paid|paid\s+(?:in\s+full|on))\b/i;
const NOT_CREDITED = /\b(?:not\s+(?:yet\s+|been\s+)?credited|no\s+credit(?:\s+note)?\s+(?:has|was|have)|have\s+not\s+(?:received|issued)\s+(?:a\s+)?credit)\b/i;
const CREDITED = /\b(?:(?:has|have|was|were)\s+(?:already\s+|been\s+)*credited|credit\s+note\s+(?:was|has\s+been)\s+(?:issued|applied)|credit\s+(?:was|has\s+been)\s+applied)\b/i;

/** Claims in the draft that the ledger contradicts. Only explicit statements are read; anything the draft leaves unsaid is not a contradiction. */
export function contradictions(text: string, f: LedgerFacts): Contradiction[] {
  const out: Contradiction[] = [], paidAny = !isZero(f.paid), creditedAny = !isZero(f.credited);
  const fmt = (v: string) => `${f.currency} ${v}`;
  for (const sentence of sentences(text)) {
    if (UNPAID.test(sentence) && paidAny && !PAID.test(sentence)) out.push({ claim: "The bill is unpaid.", ledger: `${fmt(f.paid)} is recorded as paid.`, sentence });
    if (PAID.test(sentence)) {
      if (!paidAny) out.push({ claim: "The bill was paid.", ledger: "No payment is recorded.", sentence });
      else for (const a of amountsIn(clauseAfter(sentence, PAID))) if (!a.readings.some((r) => readings(f.paid).has(r) || readings(f.billed).has(r))) out.push({ claim: `Paid ${a.text}.`, ledger: `${fmt(f.paid)} is recorded as paid.`, sentence });
    }
    if (NOT_CREDITED.test(sentence) && creditedAny) out.push({ claim: "No credit has been given.", ledger: `${fmt(f.credited)} is already credited.`, sentence });
    if (CREDITED.test(sentence) && !creditedAny) out.push({ claim: "A credit was applied.", ledger: "No credit is recorded against this bill.", sentence });
    // "Outstanding" or "still owed" next to an amount: that amount must be what the ledger says is open, or the amount in dispute.
    if (/\b(?:outstanding|still\s+owe[sd]?|balance\s+(?:due|remaining))\b/i.test(sentence)) {
      for (const a of amountsIn(sentence)) if (!isZero(f.open) && !a.readings.some((r) => readings(f.open).has(r) || readings(f.disputed).has(r) || readings(f.billed).has(r))) out.push({ claim: `${a.text} is outstanding.`, ledger: `${fmt(f.open)} is open.`, sentence });
    }
  }
  return out;
}

export function gateDispute(text: string, rec: VerifiedRecord, facts: LedgerFacts): DisputeGate {
  const check = verifyDraft(text, ledgerRecord(rec, facts)), bad = contradictions(text, facts);
  const reasons = [
    ...(check.ok ? [] : [`${check.violations.length} figure${check.violations.length === 1 ? "" : "s"} not on the bill, in the checks or in your records: ${[...new Set(check.violations.map((v) => v.text))].slice(0, 5).join(", ")}.`]),
    ...bad.map((c) => `${c.claim} Your records say: ${c.ledger}`),
  ];
  return { allowed: check.ok && bad.length === 0, check, contradictions: bad, reasons };
}
