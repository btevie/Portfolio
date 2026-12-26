/**
 * Consistency of the identifiers on a bill against their own format and against every other stored bill. Review only: nothing here
 * puts money at stake, and nothing is looked up outside this device. Account-number (IBAN) swaps within one vendor are payment-guard's.
 */
import { readPayDetails } from "../ap/payee-drift";
import { relatedVendors } from "../longitudinal";
import { maskAccount, maskSwift, sameAccount, sameSwift } from "../pro/payee-fingerprint";
import type { AuditFinding, Invoice, PayDetails } from "../types";
import { priorInvoices } from "./history";
import { makeFinding } from "./rules/util";
import type { AuditContext } from "./types";

const digits = (s: string) => [...s].map(Number);
const mod97 = (s: string) => digits(s).reduce((r, d) => (r * 10 + d) % 97, 0);
const luhn = (s: string) => digits(s).reverse().reduce((a, d, i) => a + (i % 2 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : d), 0) % 10 === 0;

/** ISO 7064 MOD 11,10 (German USt-IdNr). */
function deCheck(s: string): boolean {
  let p = 10;
  for (const d of digits(s.slice(0, 8))) { const t = (d + p) % 10 || 10; p = (2 * t) % 11; }
  return (11 - p) % 10 === Number(s[8]);
}
/** Old Dutch numbers pass the eleven test on the nine digits; sole-trader numbers since 2020 pass modulo 97 on the whole id (N=23, L=21, B=11). */
function nlCheck(id: string): boolean {
  const eleven = digits(id.slice(2, 11)).reduce((a, d, i) => a + d * (i < 8 ? 9 - i : -1), 0) % 11 === 0;
  return eleven || mod97([...id].map((c) => (/[A-Z]/.test(c) ? String(c.charCodeAt(0) - 55) : c)).join("")) === 1;
}

const VAT: Record<string, { shape: RegExp; check?: (id: string) => boolean }> = {
  NL: { shape: /^NL\d{9}B\d{2}$/, check: nlCheck },
  DE: { shape: /^DE\d{9}$/, check: (id) => deCheck(id.slice(2)) },
  BE: { shape: /^BE[01]\d{9}$/, check: (id) => 97 - mod97(id.slice(2, 10)) === Number(id.slice(10)) },
  FR: { shape: /^FR[A-HJ-NP-Z0-9]{2}\d{9}$/, check: (id) => !/^FR\d{2}/.test(id) || (12 + 3 * mod97(id.slice(4))) % 97 === Number(id.slice(2, 4)) },
  IT: { shape: /^IT\d{11}$/, check: (id) => luhn(id.slice(2)) },
  GB: { shape: /^GB(\d{9}|\d{12}|GD\d{3}|HA\d{3})$/ },
  AT: { shape: /^ATU\d{8}$/ },
  ES: { shape: /^ES[A-Z0-9]\d{7}[A-Z0-9]$/ },
};

/** Why a tax number cannot be right, or null. Only countries listed above are judged; anything else passes. */
export function taxIdProblem(id: string): string | null {
  const rule = VAT[id.slice(0, 2)];
  if (!rule || !/^[A-Z]{2}[A-Z]?\d/.test(id)) return null;
  if (!rule.shape.test(id)) return `It does not have the shape of a ${id.slice(0, 2)} VAT number.`;
  return rule.check && !rule.check(id) ? "Its check digits do not fit the rest of the number." : null;
}

const read = new WeakMap<Invoice, PayDetails>();
const detailsOf = (i: Invoice): PayDetails => read.get(i) ?? (read.set(i, readPayDetails(i)), read.get(i)!);

type Holder = { inv: Invoice; kind: "taxId" | "iban"; value: string };
const indexes = new WeakMap<Invoice[], Map<string, Holder[]>>();
function identifierIndex(invoices: Invoice[]): Map<string, Holder[]> {
  let hit = indexes.get(invoices);
  if (!hit) {
    indexes.set(invoices, (hit = new Map()));
    for (const inv of invoices) {
      if (inv.isCredit) continue;
      const d = detailsOf(inv);
      for (const kind of ["taxId", "iban"] as const) {
        const value = d[kind];
        if (value) hit.set(`${kind}:${value}`, [...(hit.get(`${kind}:${value}`) ?? []), { inv, kind, value }]);
      }
    }
  }
  return hit;
}

const short = (v: string) => `…${v.slice(-6)}`;

export function identifierFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  if (inv.isCredit) return [];
  const mine = detailsOf(inv), out: AuditFinding[] = [];
  if (!mine.taxId && !mine.swift && !mine.account && !mine.iban) return out; // most bills: nothing to compare, so no history is walked
  const add = (key: string, title: string, explanation: string, expected: string, actual: string, evidence: string[], uncertainty: string) => out.push(makeFinding(inv, {
    ruleId: "unexpected_fee", key, classification: "REVIEW_NEEDED", severity: "medium", title, explanation, expected, actual, difference: "Identifier check", evidence,
    confidence: "medium", confidenceReason: "Compared as written on the bills saved on this device.", uncertainty,
    recommendedAction: "Check it with the vendor using contact details you already had, before you pay.",
  }));

  const problem = mine.taxId ? taxIdProblem(mine.taxId) : null;
  if (problem) add("taxid-format", `Tax number is not a valid number (${mine.taxId})`, problem, "A tax number that passes its own check", mine.taxId!, [`Found: ${mine.taxId}`, problem], "The bill may have been misread, or the number printed may be yours rather than the vendor's.");

  // Against this vendor's earlier bills: a number or rail never seen before, where an earlier one exists.
  const prior = priorInvoices(inv, ctx).filter((p) => !p.isCredit).map((p) => ({ p, d: detailsOf(p) }));
  const drift = (field: "taxId" | "swift" | "account", name: string, same: (a: string, b: string) => boolean, show: (v: string) => string) => {
    const value = mine[field], seen = prior.filter((x) => x.d[field]);
    if (!value || !seen.length || seen.some((x) => same(x.d[field]!, value))) return;
    const last = seen[seen.length - 1];
    add(`drift-${field}`, `${name} changed from earlier bills (${inv.vendorName})`, `This bill shows a ${name.toLowerCase()} that none of the ${seen.length} earlier bill${seen.length === 1 ? "" : "s"} with one carried.`, show(last.d[field]!), show(value), [`Bill ${last.p.number}: ${show(last.d[field]!)}`, `This bill: ${show(value)}`], "Vendors do change banks and legal entities; an earlier bill may also have been misread.");
  };
  drift("taxId", "Tax number", (a, b) => a === b, short);
  drift("swift", "Bank code (SWIFT/BIC)", sameSwift, maskSwift);
  drift("account", "Account number", sameAccount, maskAccount);

  // Against other vendors. Three or more sharing a number means it is probably your own, or a shared payment service: not reported.
  for (const [kind, name] of [["taxId", "tax number"], ["iban", "account number (IBAN)"]] as const) {
    const value = mine[kind];
    if (!value) continue;
    const others = (identifierIndex(ctx.invoices).get(`${kind}:${value}`) ?? []).filter(({ inv: o }) =>
      o.id !== inv.id && o.vendorId !== inv.vendorId && !relatedVendors(o.vendorName, inv.vendorName) && (o.date < inv.date || (o.date === inv.date && o.createdAt < inv.createdAt)));
    if (!others.length || new Set(others.map((o) => o.inv.vendorId)).size > 1) continue;
    const o = others[0].inv;
    add(`shared-${kind}`, `Same ${name} as another vendor (${o.vendorName})`, `${inv.vendorName} shows the ${name} ${short(value)}, which bill ${o.number} from ${o.vendorName} also carried.`, `A ${name} of its own`, short(value), [`Bill ${o.number} (${o.vendorName}): ${short(value)}`, `This bill (${inv.vendorName}): ${short(value)}`], "Companies in one group, a collection agency or your own number printed on both bills can explain it.");
  }
  return out;
}
