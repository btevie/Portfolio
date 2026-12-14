import { D, str2 } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import type { Invoice, MedicalBill } from "../types";
import type { BankTx } from "../payments/match";
import { reconcile } from "./reconcile";

// Dutch → English billing vocabulary. Deliberately small: a word that is not listed is compared as written.
const SYNONYMS: Record<string, string> = { periodiek: "periodic", periodieke: "periodic", mondonderzoek: "oral exam", controle: "checkup", administratiekosten: "admin fee", administration: "admin", maintenance: "fee", account: "admin", onderhoud: "fee", abonnement: "subscription", maandelijks: "monthly", consult: "consultation", foto: "xray", "röntgenfoto": "xray", verzendkosten: "shipping fee", korting: "discount", toeslag: "surcharge", examination: "exam" };

const canonical = (s: string) => new Set(normalizeDescription(s).split(/\s+/).filter((w) => w && !/^[a-z]?\d+$/i.test(w)).flatMap((w) => (SYNONYMS[w] ?? w).split(" ")));

/** Two lines on one bill that read alike after translation and cost exactly the same per unit. A question, never proof. */
export function translatedDuplicates(inv: Invoice): { first: string; second: string; amount: string }[] {
  const out: { first: string; second: string; amount: string }[] = [];
  const lines = inv.lineItems.filter((l) => D(l.total).gt(0)).slice(0, 500);
  for (let a = 0; a < lines.length; a++) for (let b = a + 1; b < lines.length; b++) {
    const x = lines[a], y = lines[b];
    if (!D(x.unitPrice).eq(D(y.unitPrice)) || normalizeDescription(x.description) === normalizeDescription(y.description)) continue;
    const s = canonical(x.description), t = canonical(y.description);
    const shared = [...s].filter((w) => t.has(w)).length;
    if (shared && shared / (s.size + t.size - shared) >= 0.6) out.push({ first: x.description, second: y.description, amount: str2(D(y.total)) });
  }
  return out;
}

/** VAT charged on a bill marked medical. Care by registered providers is usually VAT-exempt; cosmetic work and goods are not. */
export const medicalVatLines = (inv: Invoice) => !inv.medical ? [] : inv.lineItems.filter((l) => D(l.taxRate ?? inv.taxRate).gt(0) && D(inv.taxAmount).gt(0)).map((l) => ({ description: l.description, rate: (l.taxRate ?? inv.taxRate)! }));

/** Bill, insurer statement and bank debit together: debits that quote this bill and total more than the statement says you owe. */
export function threeWay(inv: Invoice, medical: MedicalBill | undefined, txs: BankTx[]): { paid: string; owed: string; excess: string } | null {
  const owed = medical?.patientResponsibility;
  if (owed === undefined || owed === "") return null;
  // Reuse the strict bill↔bank match: an unpaid copy of the bill yields one "paid_but_open" per covering debit.
  const lines = new Set(txs.filter((t) => reconcile([{ ...t, amount: inv.total }], [{ ...inv, paymentStatus: "unpaid" }]).length).map((t) => t.line));
  const paid = txs.filter((t) => lines.has(t.line)).reduce((a, t) => a.plus(D(t.amount)), D(0));
  return paid.gt(D(owed).plus("0.01")) ? { paid: str2(paid), owed: str2(D(owed)), excess: str2(paid.minus(D(owed))) } : null;
}
