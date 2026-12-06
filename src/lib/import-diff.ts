import { dedupedAmountAtRisk } from "./audit/engine";
import { D } from "./audit/money";
import { auditAll, openFindings } from "./data/selectors";
import type { AppState, AuditFinding, Invoice } from "./types";

export interface ImportDiff {
  /** Bills present now that were not there before (credit notes are counted separately). */
  added: Invoice[];
  credits: Invoice[];
  /** New price findings, one per bill, the largest first. */
  priceHikes: { invoice: Invoice; finding: AuditFinding }[];
  /** Bills whose payment details failed a check: hold payment until confirmed. */
  ibanHolds: { invoice: Invoice; finding: AuditFinding }[];
  /** Open findings that did not exist before the import. */
  newFindings: number;
  /** Money newly at stake, counted once per bill and line, never above a bill's total. */
  newSavings: string;
  currencyMixed: boolean;
}

const byRisk = (a: { finding: AuditFinding }, b: { finding: AuditFinding }) => D(b.finding.amountAtRisk).comparedTo(D(a.finding.amountAtRisk)) || a.finding.id.localeCompare(b.finding.id);

/** What an import changed: new bills, price hikes, payment-detail holds and the money newly uncovered. Pure and deterministic; reads only the two states. */
export function importDiff(before: AppState, after: AppState): ImportDiff {
  const had = new Set(before.invoices.map((i) => i.id));
  const fresh = after.invoices.filter((i) => !had.has(i.id));
  const beforeOpen = new Set(openFindings(before, auditAll(before)).map((f) => f.id));
  const nowOpen = openFindings(after, auditAll(after)).filter((f) => !beforeOpen.has(f.id) && !f.informational);
  const byId = new Map(after.invoices.map((i) => [i.id, i]));
  const pick = (test: (f: AuditFinding) => boolean) => {
    const best = new Map<string, { invoice: Invoice; finding: AuditFinding }>();
    for (const f of nowOpen) {
      const invoice = byId.get(f.invoiceId);
      if (!invoice || !test(f)) continue;
      const cur = best.get(f.invoiceId);
      if (!cur || byRisk({ finding: f }, cur) < 0) best.set(f.invoiceId, { invoice, finding: f });
    }
    return [...best.values()].sort(byRisk);
  };
  const currencies = new Set(nowOpen.map((f) => byId.get(f.invoiceId)?.currency).filter(Boolean));
  return {
    added: fresh.filter((i) => !i.isCredit), credits: fresh.filter((i) => i.isCredit),
    priceHikes: pick((f) => f.ruleId === "price_history"),
    ibanHolds: pick((f) => /:iban-/.test(f.id)),
    newFindings: nowOpen.length,
    newSavings: dedupedAmountAtRisk(nowOpen, after.invoices),
    currencyMixed: currencies.size > 1,
  };
}

/** One sentence for the banner, or null when nothing changed. */
export function diffHeadline(d: ImportDiff): string | null {
  const parts = [
    d.added.length && `${d.added.length} new bill${d.added.length === 1 ? "" : "s"}`,
    d.credits.length && `${d.credits.length} credit note${d.credits.length === 1 ? "" : "s"}`,
    d.priceHikes.length && `${d.priceHikes.length} price hike${d.priceHikes.length === 1 ? "" : "s"}`,
    d.ibanHolds.length && `${d.ibanHolds.length} payment hold${d.ibanHolds.length === 1 ? "" : "s"}`,
  ].filter(Boolean) as string[];
  return parts.length ? parts.join(", ") : null;
}
