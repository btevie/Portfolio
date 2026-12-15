import { normalizeInvoiceNumber } from "../audit/normalize";
import { realBills } from "../parity/bills";
import type { Invoice } from "../types";
import { cents, dayDiff, fromCents, make, money, type ReconFinding } from "./common";
import type { Statement, StatementLine } from "./reconcile";

/**
 * Several statement rows against one bill, or one batch row against several bills. Overbill only proposes these.
 * A group changes the findings once you confirm it (or build it by hand); until then the rows stay unmatched and are reported as such.
 */
export interface StatementLink { id: string; statementId: string; lineIds: string[]; invoiceIds: string[]; manual: boolean }
export interface GroupProposal {
  id: string; statementId: string; lineIds: string[]; invoiceIds: string[];
  /** How it was found: bill numbers listed in the row's reference, an amount equal to a set of bills, or rows that add up to one bill. */
  basis: "reference" | "amount" | "rows";
  /** More than one grouping fits the same figures: pick the right one, or none. */
  ambiguous: boolean;
  /** Numbers in the reference that match no saved bill. */
  missingRefs: string[];
  rowCents: number; invoiceCents: number;
}

const MIN_SIZE = 2, MAX_SIZE = 6, POOL = 14, WINDOW_DAYS = 120, STEP_CAP = 200_000;
export const groupId = (statementId: string, lineIds: string[], invoiceIds: string[]) => `grp:${statementId}:${[...lineIds].sort().join("+")}>${[...invoiceIds].sort().join("+")}`;
export const rowCents = (rows: Pick<StatementLine, "amount">[]) => rows.reduce((a, r) => a + cents(r.amount), 0);
export const billCents = (bills: Pick<Invoice, "total">[]) => bills.reduce((a, b) => a + cents(b.total), 0);

/** Up to `limit` sets of 2..6 items adding to exactly `target` cents. Sorted by id and bounded, so the answer never depends on input order or runs away. */
export function subsetSums(items: { id: string; c: number }[], target: number, min = MIN_SIZE, max = MAX_SIZE, limit = 3): string[][] {
  const s = items.filter((x) => x.c > 0).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), out: string[][] = [], pick: string[] = [];
  let steps = 0;
  const go = (from: number, left: number) => {
    if (out.length >= limit || steps++ > STEP_CAP) return;
    if (left === 0) { if (pick.length >= min) out.push([...pick]); return; }
    if (pick.length >= max) return;
    for (let j = from; j < s.length; j++) if (s[j].c <= left) { pick.push(s[j].id); go(j + 1, left - s[j].c); pick.pop(); }
  };
  if (target > 0) go(0, target);
  return out;
}

const nearest = <T extends { date: string; id: string }>(list: T[], date: string): T[] => [...list].sort((a, b) => Math.abs(dayDiff(a.date, date)) - Math.abs(dayDiff(b.date, date)) || (a.id < b.id ? -1 : 1)).slice(0, POOL);

export function proposeGroups(st: Statement, invoices: Invoice[], links: StatementLink[] = [], rejected: string[] = []): GroupProposal[] {
  const mineLinks = links.filter((l) => l.statementId === st.id), usedLines = new Set(mineLinks.flatMap((l) => l.lineIds)), usedBills = new Set(mineLinks.flatMap((l) => l.invoiceIds));
  const free = realBills(invoices).filter((i) => i.vendorId === st.vendorId && i.currency === st.currency && !usedBills.has(i.id));
  const byRef = (ref: string) => { const k = normalizeInvoiceNumber(ref); return k ? free.find((i) => normalizeInvoiceNumber(i.number) === k) : undefined; };
  const rows = st.lines.filter((l) => !usedLines.has(l.id) && l.kind !== "credit");
  // A row that names one bill, or has no reference and matches one by exact amount and date, is not part of a group.
  const single = (l: StatementLine) => byRef(l.ref) ?? (!normalizeInvoiceNumber(l.ref) && l.kind === "charge" ? free.find((i) => cents(i.total) === cents(l.amount) && Math.abs(dayDiff(i.date, l.date)) <= 7) : undefined);
  const claimed = new Set<string>(), open: StatementLine[] = [];
  for (const l of rows) { const b = single(l); if (b) claimed.add(b.id); else open.push(l); }
  const out: GroupProposal[] = [], takenRows = new Set<string>(), takenBills = new Set<string>(), seen = new Set<string>();
  const push = (p: Omit<GroupProposal, "id" | "rowCents" | "invoiceCents" | "missingRefs"> & { missingRefs?: string[] }, ambiguousTake: boolean) => {
    const id = groupId(st.id, p.lineIds, p.invoiceIds);
    if (seen.has(id) || rejected.includes(id)) return;
    seen.add(id);
    out.push({ ...p, id, lineIds: [...p.lineIds].sort(), invoiceIds: [...p.invoiceIds].sort(), missingRefs: p.missingRefs ?? [], rowCents: rowCents(st.lines.filter((l) => p.lineIds.includes(l.id))), invoiceCents: billCents(free.filter((i) => p.invoiceIds.includes(i.id))) });
    if (!ambiguousTake) { p.lineIds.forEach((x) => takenRows.add(x)); p.invoiceIds.forEach((x) => takenBills.add(x)); }
  };

  // 1. A row whose reference lists several bill numbers.
  for (const l of open) {
    const tokens = l.ref.split(/[\s,;+&/|]+/).filter((t) => /\d/.test(t)), hit = new Map<string, Invoice>(), missing: string[] = [];
    for (const t of tokens) { const b = byRef(t); if (b) hit.set(b.id, b); else missing.push(t); }
    if (tokens.length >= 2 && hit.size >= 2) push({ statementId: st.id, lineIds: [l.id], invoiceIds: [...hit.keys()], basis: "reference", ambiguous: false, missingRefs: missing }, false);
  }
  // 2. One row that equals the total of several bills.
  for (const l of open.filter((x) => !takenRows.has(x.id))) {
    const pool = nearest(free.filter((i) => !claimed.has(i.id) && !takenBills.has(i.id) && Math.abs(dayDiff(i.date, l.date)) <= WINDOW_DAYS), l.date);
    const sols = subsetSums(pool.map((i) => ({ id: i.id, c: cents(i.total) })), cents(l.amount));
    for (const s of sols) push({ statementId: st.id, lineIds: [l.id], invoiceIds: s, basis: "amount", ambiguous: sols.length > 1 }, sols.length > 1);
  }
  // 3. Several rows that add up to one bill (part payments, instalments).
  for (const b of free.filter((i) => !claimed.has(i.id) && !takenBills.has(i.id))) {
    for (const kind of ["charge", "payment"] as const) {
      const pool = nearest(open.filter((l) => l.kind === kind && !takenRows.has(l.id)), b.date);
      const sols = subsetSums(pool.map((l) => ({ id: l.id, c: cents(l.amount) })), cents(b.total));
      for (const s of sols) push({ statementId: st.id, lineIds: s, invoiceIds: [b.id], basis: "rows", ambiguous: sols.length > 1 }, sols.length > 1);
    }
  }
  return out;
}

/** The confirmed groups, compared in whole cents: what the rows say against what the bills say. */
export function groupFindings(st: Statement, links: StatementLink[], invoices: Invoice[]): ReconFinding[] {
  const out: ReconFinding[] = [];
  for (const link of links.filter((l) => l.statementId === st.id)) {
    const rows = st.lines.filter((l) => link.lineIds.includes(l.id)), bills = link.invoiceIds.map((id) => invoices.find((i) => i.id === id && !i.isCredit));
    if (!rows.length || bills.some((b) => !b || b.currency !== st.currency)) continue;
    const real = bills as Invoice[], billed = billCents(real), list = real.map((b) => b.number).join(", ");
    for (const kind of ["charge", "payment"] as const) {
      const part = rows.filter((l) => (kind === "payment" ? l.kind !== "charge" : l.kind === "charge")), got = rowCents(part), diff = got - billed;
      if (!part.length || diff === 0) continue;
      const charge = kind === "charge", abs = Math.abs(diff), c = st.currency;
      const evidence = [`Statement "${st.label}" rows: ${part.map((l) => `${l.date} ${l.ref || "no reference"} ${money(l.amount, c)}`).join("; ")}`, `Bills ${list}: ${money(fromCents(billed), c)}`, link.manual ? "Grouped by you" : "Grouping confirmed by you"];
      out.push(make(real[0], { key: `${st.id}:${link.id}:${kind}`, kind: "batch_mismatch", severity: charge && diff < 0 ? "low" : abs >= 5000 ? "high" : "medium",
        title: charge ? (diff > 0 ? `Batch charge is above the ${real.length} bill${real.length === 1 ? "" : "s"} it covers` : `Batch charge is below the ${real.length} bill${real.length === 1 ? "" : "s"} it covers`) : (diff < 0 ? "Batch payment is short of the bills it covers" : "Batch payment is above the bills it covers"),
        detail: `${charge ? "The statement charges" : "The statement received"} ${money(fromCents(got), c)} for ${list}, which add up to ${money(fromCents(billed), c)}: ${money(fromCents(abs), c)} ${diff > 0 ? "more" : "less"}.`,
        expected: money(fromCents(billed), c), actual: money(fromCents(got), c), amount: charge && diff < 0 ? "0.00" : fromCents(abs), evidence,
        uncertainty: "A fee, rounding, early-payment discount or a bill missing from the group would explain the gap. Change the group if the match is wrong." }));
    }
  }
  return out;
}
