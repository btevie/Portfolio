/**
 * Replacement chains: a bill replaced by a revised bill, or reversed by a credit memo, possibly more than once (A → B → C).
 * Pure and deterministic. Nothing is written; the original stays on record exactly as it was read.
 */
import { toMinor, fromMinor } from "../engine/minor";
import type { AppState, Invoice } from "../types";

const MAX_HOPS = 50;
const ZERO = BigInt(0);

export type ChainEnd = "bill" | "credit" | "missing" | "voided" | "cycle" | "none";
export interface ReplacementChain {
  /** The bill the chain starts from, then each replacement in order. */
  ids: string[];
  /** The last record in the chain, when it exists. */
  head?: Invoice;
  /** bill: a live revised bill stands in for it. credit: a credit memo reverses it. missing / voided / cycle: the link cannot be trusted. none: not replaced. */
  end: ChainEnd;
}

export function replacementChain(invoices: readonly Invoice[], id: string): ReplacementChain {
  const by = new Map(invoices.map((i) => [i.id, i]));
  const ids = [id], seen = new Set([id]);
  let cur = by.get(id);
  if (!cur) return { ids, end: "missing" };
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const next = cur.voided?.supersededBy;
    if (!cur.voided || !next) return { ids, head: cur, end: cur.voided ? "voided" : cur.isCredit ? "credit" : ids.length > 1 ? "bill" : "none" };
    if (seen.has(next)) return { ids: [...ids, next], end: "cycle" };
    const n = by.get(next);
    ids.push(next); seen.add(next);
    if (!n) return { ids, end: "missing" };
    cur = n;
  }
  return { ids, head: cur, end: "cycle" };
}

export interface SupersessionPosition {
  /** Original (first, voided) bill and where the chain ends. */
  originId: string; headId: string | null; end: ChainEnd;
  currency: string;
  /** Payments recorded on the replaced bills along the chain. Refund owed to you, or money to move onto the replacement. */
  paidOnReplaced: string;
  /** The replacement's own total, or for a credit memo the amount it reverses. */
  headTotal: string | null;
  /** headTotal − what the replaced bill said: how much the revision moved the amount (negative: lower). Null without a live head. */
  revisionDelta: string | null;
  /** What is still owed on the head if the payments on replaced bills are applied to it; floors at zero. Null for a credit memo or a broken chain. */
  openIfCarried: string | null;
}

/** How a replaced bill stands: what replaced it, what was already paid on the old one, and how far the revision moved the amount. */
export function supersessionPosition(state: Pick<AppState, "invoices">, id: string): SupersessionPosition | null {
  const first = state.invoices.find((i) => i.id === id);
  if (!first?.voided) return null;
  const chain = replacementChain(state.invoices, id), cur = first.currency, byId = new Map(state.invoices.map((i) => [i.id, i]));
  const replaced = chain.ids.map((x) => byId.get(x)).filter((i): i is Invoice => !!i && !!i.voided && i.currency === cur);
  const paid = (i: Invoice) => (i.paymentStatus === "paid" ? toMinor(i.total, cur) : i.paidAmount ? toMinor(i.paidAmount, cur) : ZERO);
  const carried = replaced.reduce((n, i) => n + paid(i), ZERO);
  const live = chain.end === "bill" && chain.head && chain.head.currency === cur ? chain.head : undefined;
  const credit = chain.end === "credit" && chain.head && chain.head.currency === cur ? chain.head : undefined;
  const prev = toMinor(replaced[replaced.length - 1]?.total ?? first.total, cur);
  const headPaid = live ? paid(live) : ZERO;
  return {
    originId: id, headId: chain.head?.id ?? null, end: chain.end, currency: cur, paidOnReplaced: fromMinor(carried, cur),
    headTotal: live ? live.total : credit ? credit.total : null,
    revisionDelta: live ? fromMinor(toMinor(live.total, cur) - prev, cur) : null,
    openIfCarried: live ? fromMinor((() => { const o = toMinor(live.total, cur) - headPaid - carried; return o > ZERO ? o : ZERO; })(), cur) : null,
  };
}

/** Does this replacement make sense for that bill? Same vendor, same currency, not itself cancelled, and not a loop back to the bill. */
export function validReplacement(invoices: readonly Invoice[], id: string, replacementId: string): string | null {
  const inv = invoices.find((i) => i.id === id), next = invoices.find((i) => i.id === replacementId);
  if (!inv) return "That bill was not found.";
  if (!next || next.id === id) return "The replacement must be another bill or a credit memo.";
  if (next.vendorId !== inv.vendorId || next.currency !== inv.currency) return "The replacement must be from the same vendor and in the same currency.";
  if (next.voided) return "The replacement is itself voided.";
  if (replacementChain(invoices, replacementId).ids.includes(id)) return "That would make the replacements loop back on themselves.";
  return null;
}
