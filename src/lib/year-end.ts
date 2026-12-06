import { D, formatMoney } from "./audit/money";
import { RULE_META } from "./audit/engine";
import { isOpen, type Audits } from "./data/selectors";
import { isSimulated } from "./evidence";
import { exhibitHtml, writer, type ExhibitSection } from "./exhibit";
import { caseFigures } from "./recovery";
import type { AppState, Currency } from "./types";

export interface YearEndOptions { year: string; redact?: boolean; includeMedical?: boolean; now?: Date }

/**
 * The year-end accounting pack as lettered exhibits: totals by currency, by vendor, by month, every finding with the decision made on it,
 * and recoveries. Amounts stay per currency and are never converted. Credit notes are listed apart and never counted as spend.
 */
export function yearEndHtml(state: AppState, audits: Audits, o: YearEndOptions): string {
  const w = writer(state, o.redact);
  const { table } = w;
  const inYear = state.invoices.filter((i) => i.date.startsWith(o.year) && !isSimulated(i) && (o.includeMedical || !i.medical));
  const bills = inYear.filter((i) => !i.isCredit), credits = inYear.filter((i) => i.isCredit);
  const sum = (xs: typeof bills, f: (i: (typeof bills)[number]) => string) => xs.reduce((a, i) => a.plus(D(f(i))), D(0));
  const byCur = new Map<Currency, typeof bills>();
  for (const i of bills) byCur.set(i.currency, [...(byCur.get(i.currency) ?? []), i]);
  const money = (v: ReturnType<typeof D>, c: Currency) => formatMoney(v, c);
  const totals = table(["Currency", "Bills", "Subtotal", "Tax", "Total billed", "Marked paid"], [...byCur].map(([c, xs]) => [c, String(xs.length), money(sum(xs, (i) => i.subtotal), c), money(sum(xs, (i) => i.taxAmount), c), money(sum(xs, (i) => i.total), c), money(sum(xs.filter((i) => i.paymentStatus === "paid"), (i) => i.total), c)]), { numeric: [1, 2, 3, 4, 5] });
  const vendors = [...new Map(bills.map((i) => [`${i.vendorId}|${i.currency}`, [i.vendorName, i.currency] as const])).entries()].map(([k, [name, c]]) => {
    const xs = bills.filter((i) => `${i.vendorId}|${i.currency}` === k);
    return [name, c, String(xs.length), money(sum(xs, (i) => i.taxAmount), c), money(sum(xs, (i) => i.total), c)];
  }).sort((a, b) => a[0].localeCompare(b[0]));
  const months = [...byCur].flatMap(([c, xs]) => [...new Set(xs.map((i) => i.date.slice(0, 7)))].sort().map((mo) => { const ms = xs.filter((i) => i.date.startsWith(mo)); return [mo, c, String(ms.length), money(sum(ms, (i) => i.taxAmount), c), money(sum(ms, (i) => i.total), c)]; }));
  const findings = bills.flatMap((i) => (audits[i.id]?.findings ?? []).filter((f) => !f.informational).map((f) => {
    const d = state.decisions[f.id] ?? (isOpen(state, f, audits) ? "open" : "closed");
    return [i.date, i.vendorName, i.number, RULE_META.find((r) => r.id === f.ruleId)?.name ?? f.ruleId, f.title, `${f.expected} → ${f.actual}`, formatMoney(f.amountAtRisk, i.currency), d];
  }));
  const cases = state.recovery.filter((r) => r.createdAt.startsWith(o.year) && r.status !== "dismissed");
  const sections: ExhibitSection[] = [
    { title: "Totals by currency", body: bills.length ? totals : "<p>No bills dated in this year.</p>" },
    { title: "By vendor", body: vendors.length ? table(["Vendor", "Currency", "Bills", "Tax", "Total billed"], vendors, { numeric: [2, 3, 4] }) : "<p>None.</p>" },
    { title: "By month", body: months.length ? table(["Month", "Currency", "Bills", "Tax", "Total billed"], months, { numeric: [2, 3, 4] }) : "<p>None.</p>" },
    { title: "Findings and decisions", body: findings.length ? table(["Date", "Vendor", "Invoice", "Check", "Finding", "Expected → billed", "Possible overcharge", "Decision"], findings, { numeric: [6] }) + `<p class="s">Findings are possible problems from automated checks, not confirmed errors. Amounts can overlap and are not added here.</p>` : "<p>No findings.</p>" },
    { title: "Recoveries", body: cases.length ? table(["Vendor", "Case", "Claimed", "Recovered or applied", "Status"], cases.map((r) => { const f = caseFigures(r); return [r.vendorName, r.title, formatMoney(r.amount, r.currency), formatMoney(f.resolved, r.currency), r.status]; }), { numeric: [2, 3] }) : "<p>None opened this year.</p>" },
    ...(credits.length ? [{ title: "Credit notes (not counted above)", body: table(["Date", "Vendor", "Number", "Amount"], credits.map((i) => [i.date, i.vendorName, i.number, formatMoney(i.total, i.currency)]), { numeric: [3] }) }] : []),
  ];
  return exhibitHtml({
    title: `Year-end pack ${o.year}`, subtitle: `${bills.length} bill${bills.length === 1 ? "" : "s"}${o.includeMedical ? "" : ", medical bills left out"}`, now: o.now ?? new Date(), w, redacted: w.redacted, sections,
    totals: bills.map((i) => ({ label: "Total billed", currency: i.currency, amount: i.total })),
    lead: `<p class="lead s">Figures are as read and confirmed in Overbill. They are not checked against a bank statement or a tax return.</p>`,
    note: "Amounts are shown per currency and never converted or added across currencies.",
  });
}
