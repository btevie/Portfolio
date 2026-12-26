/**
 * The dispute interval for one bill whose figures are in doubt (a line that does not multiply out, a total that does not add up,
 * a credit note that is linked but not applied). Each reading is audited on a copy; the saved bill and the review gate are untouched.
 */
import { creditPosition } from "../credits";
import { mulMinor, fromMinor, toMinor } from "../engine/minor";
import { signFlipSets } from "../engine/sign-flip";
import { shadowInterval, type Ambiguity, type DisputeInterval } from "../engine/shadow-ledger";
import { variants } from "../extraction/ocr-arithmetic";
import type { AppState, Invoice, InvoiceLineItem } from "../types";
import { auditInvoice, dedupedAmountAtRisk } from "./engine";
import type { AuditContext } from "./types";
import { holdOf, residualOf } from "./verified";

/** Accepts a copy as read one particular way, so the gate does not hold the shadow copy. */
const settled = (i: Invoice): Invoice => ({ ...i, figuresConfirmed: residualOf(i)?.stamp, unconfirmedFields: [], ocrConfidence: undefined });

/** The doubts the bill itself carries. */
export function billAmbiguities(inv: Invoice): Ambiguity<Invoice>[] {
  const hold = holdOf(inv);
  if (!hold) return [];
  return hold.fields.map((f): Ambiguity<Invoice> => {
    const reason = `${f.label}: ${f.why}`;
    if (f.reason === "mismatch") {
      // As printed, the total misread, or one of the smallest sets of signs that closes the gap.
      const found = signFlipSets(inv.lineItems.map((l) => toMinor(l.total, inv.currency)), residualOf(inv)!.residualMinor);
      // More sign readings than can be listed: the range would not cover them all, so no amount is given.
      if (found.sets.length && found.truncated) return { reason, readings: null };
      const flips = found.sets;
      // A reading that changes the total or a sign re-adds the subtotal from the lines: the old subtotal would contradict it and look like a charge.
      return { reason, readings: [(i) => i, (i) => ({ ...i, total: residualOf(i)!.expected, subtotal: "0.00" }), ...flips.map((set) => (i: Invoice) => ({ ...i, subtotal: "0.00", lineItems: i.lineItems.map((l, n) => (set.includes(n) ? { ...l, total: negated(l.total, i.currency), unitPrice: negated(l.unitPrice, i.currency) } : l)) }))] };
    }
    if (f.reason === "line_math") {
      const id = f.field.slice("line:".length), line = inv.lineItems.find((l) => l.id === id)!;
      const set = (patch: Partial<InvoiceLineItem>) => (i: Invoice) => ({ ...i, lineItems: i.lineItems.map((l) => (l.id === id ? { ...l, ...patch } : l)) });
      // A quantity or unit price one OCR slip away that makes the line multiply out is as good a reading as a misread total.
      const slips = (["quantity", "unitPrice"] as const).flatMap((k) => variants(line[k]).filter((v) => mulMinor(k === "quantity" ? v : line.quantity, k === "unitPrice" ? v : line.unitPrice, inv.currency) === toMinor(line.total, inv.currency)).map((v) => set({ [k]: v }))).slice(0, 2);
      return { reason, readings: [(i) => i, set({ total: fromMinor(mulMinor(line.quantity, line.unitPrice, inv.currency), inv.currency) }), ...slips] };
    }
    return { reason, readings: null };
  });
}

const negated = (v: string, currency: string) => fromMinor(-toMinor(v, currency), currency);

/** Credit notes linked to this bill and not yet applied or refunded, minor units. */
export function pendingCreditMinor(state: Pick<AppState, "invoices" | "credits">, inv: Invoice): bigint {
  return state.invoices.filter((c) => c.isCredit && c.currency === inv.currency).reduce((sum, c) => {
    const p = creditPosition(state, c);
    return p.related?.id === inv.id ? sum + toMinor(p.remaining.toFixed(2), inv.currency) : sum;
  }, BigInt(0));
}

/** Null when nothing is in doubt: the findings' own figures stand. `keep` drops findings the person has already settled. */
export function disputeRange(inv: Invoice, ctx: AuditContext, pendingCredit = BigInt(0), keep: (findingId: string) => boolean = () => true): DisputeInterval | null {
  if (inv.isCredit) return null;
  const doubts = billAmbiguities(inv);
  const zero = BigInt(0);
  type World = { inv: Invoice; credit: bigint };
  const all: Ambiguity<World>[] = doubts.map((a) => ({ reason: a.reason, readings: a.readings?.map((r) => (w: World) => ({ ...w, inv: r(w.inv) })) ?? null }));
  if (pendingCredit > zero) all.push({ reason: `A credit note of ${fromMinor(pendingCredit, inv.currency)} ${inv.currency} is linked to this bill but not confirmed as applied.`, readings: [(w) => w, (w) => ({ ...w, credit: pendingCredit })] });
  if (!all.length) return null;
  return shadowInterval<World>({ inv, credit: zero }, all, (w) => {
    const read = doubts.length ? settled(w.inv) : w.inv;
    const found = auditInvoice(read, ctx).findings.filter((f) => keep(f.id));
    const left = toMinor(dedupedAmountAtRisk(found, [read]), inv.currency) - w.credit;
    return left > zero ? left : zero;
  });
}
