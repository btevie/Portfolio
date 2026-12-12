/**
 * Which source governs when two documents disagree, stated once. A signed contract beats a quote, a quote beats what a vendor charged before,
 * and the insurer's explanation of benefits beats everything on what the patient owes. The bill itself is the thing being checked, so it
 * governs only when nothing else speaks to the question. Pure: it ranks sources and explains the ranking; it never changes an amount.
 */
export type SourceKind = "contract" | "estimate" | "eob" | "prior" | "bill";
export type Question = "price" | "quantity" | "patient_share" | "terms";

/** Highest authority first, per question. */
export const PRECEDENCE: Readonly<Record<Question, readonly SourceKind[]>> = {
  price: ["contract", "estimate", "prior", "bill"],
  quantity: ["estimate", "contract", "prior", "bill"],
  patient_share: ["eob", "contract", "estimate", "bill"],
  terms: ["contract", "estimate", "prior", "bill"],
};
export const SOURCE_LABEL: Record<SourceKind, string> = { contract: "your contract rate", estimate: "the estimate you were given", eob: "the insurer's explanation of benefits", prior: "this vendor's earlier bills", bill: "the bill itself" };

/** The order the pills read in: the source that would win a price question first. Sources that never answer a price question follow in their own order. */
export const DISPLAY_ORDER: readonly Exclude<SourceKind, "bill">[] = ["contract", "estimate", "eob", "prior"];

/** What a finding is asking, from its id: an insurer-share check is about the patient share, a quantity check about quantity. */
export function questionOf(f: { id: string; ruleId: string }): Question {
  if (/eob|med-balance|uncredited-insurer|writeoff/.test(f.id)) return "patient_share";
  if (/units|meter|time-|shrink-line|quantity|estimate-.*qty/.test(f.id)) return "quantity";
  if (/terms|promo|renewal/.test(f.id)) return "terms";
  return "price";
}

/** The source with the most authority among those available, or null when none is. */
export function governing(q: Question, available: readonly SourceKind[]): SourceKind | null {
  return PRECEDENCE[q].find((s) => available.includes(s)) ?? null;
}

export interface Claim { source: SourceKind; /** Exact figure as text, in one currency. */ value: string }
export interface Resolved { governing: Claim; overruled: { claim: Claim; why: string }[]; /** Every source states the same figure. */ agree: boolean }

/** Picks the governing figure among claims about one question and says why each other one gives way. Equal figures from different sources agree. */
export function resolveFigure(q: Question, claims: readonly Claim[]): Resolved | null {
  const order = PRECEDENCE[q];
  const ranked = claims.filter((c) => order.includes(c.source)).sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source));
  if (!ranked.length) return null;
  const [top, ...rest] = ranked;
  const same = (a: string, b: string) => a === b;
  return {
    governing: top,
    agree: rest.every((c) => same(c.value, top.value)),
    overruled: rest.filter((c) => !same(c.value, top.value)).map((claim) => ({ claim, why: `${SOURCE_LABEL[top.source]} outranks ${SOURCE_LABEL[claim.source]} on this question.` })),
  };
}

/** Sources a finding was checked against, ordered by how much they govern for what that finding asks. */
export function orderByAuthority<S extends Exclude<SourceKind, "bill">>(f: { id: string; ruleId: string }, refs: readonly S[]): S[] {
  const order = PRECEDENCE[questionOf(f)];
  return [...refs].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}
