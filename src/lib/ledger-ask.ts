/** "Ask your ledger": fixed question types answered from saved records, each with links to what was counted. No model, no network. */
import { D, Decimal, formatMoney, str2 } from "./audit/money";
import { isSimulated } from "./evidence";
import { atStakeByCurrency, paymentStatusAt, vendorStats, type Audits } from "./data/selectors";
import { caseFigures } from "./recovery";
import { subscriptions } from "./subs";
import type { AppState, Invoice, ISODate } from "./types";

export interface Citation { label: string; href: string }
export interface Answer { text: string; citations: Citation[] }
export const EXAMPLES = ["What is overdue?", "How much did I spend this year?", "Which subscriptions do I have?", "What went up in price?", "Open disputes", "What have I recovered?"];

const cite = (i: Invoice): Citation => ({ label: `${i.vendorName} ${i.number} · ${formatMoney(i.total, i.currency)}`, href: `/invoices/${i.id}` });
const totals = (rows: { currency: string; amount: string | Decimal }[]) => {
  const by = new Map<string, Decimal>();
  for (const r of rows) by.set(r.currency, (by.get(r.currency) ?? D(0)).plus(D(r.amount.toString())));
  return [...by].map(([c, v]) => formatMoney(str2(v), c)).join(" and ") || "nothing";
};

export function askLedger(question: string, s: AppState, audits: Audits, today: ISODate): Answer {
  const q = question.toLowerCase();
  const vendor = s.vendors.find((v) => q.includes(v.name.toLowerCase()) || q.includes(v.name.toLowerCase().split(" ")[0]));
  const bills = s.invoices.filter((i) => !i.isCredit && !isSimulated(i) && (!vendor || i.vendorId === vendor.id));
  const of = vendor ? ` for ${vendor.name}` : "";
  const list = (xs: Invoice[]) => xs.slice(0, 6).map(cite);
  if (/disput|case|claim/.test(q)) {
    const open = s.recovery.filter((r) => (!vendor || r.vendorId === vendor.id) && r.status !== "recovered" && r.status !== "dismissed");
    return { text: `${open.length} open dispute${open.length === 1 ? "" : "s"}${of}, ${totals(open.map((r) => ({ currency: r.currency, amount: caseFigures(r).outstanding })))} still outstanding.`, citations: open.slice(0, 6).map((r) => ({ label: `${r.vendorName}: ${r.title}`, href: `/disputes?case=${encodeURIComponent(r.id)}` })) };
  }
  if (/recover|got back|refunded|saved/.test(q)) {
    const got = s.recovery.filter((r) => (!vendor || r.vendorId === vendor.id) && caseFigures(r).resolved.gt(0));
    return { text: `${totals(got.map((r) => ({ currency: r.currency, amount: caseFigures(r).resolved })))} recorded as credited or received${of}.`, citations: got.slice(0, 6).map((r) => ({ label: `${r.vendorName}: ${r.title}`, href: `/disputes?case=${encodeURIComponent(r.id)}` })) };
  }
  if (/overdue|past due/.test(q) || /\b(owe|unpaid|to pay)\b/.test(q)) {
    const late = /overdue|past due/.test(q);
    const xs = bills.filter((i) => (late ? paymentStatusAt(i, today) === "overdue" : i.paymentStatus !== "paid"));
    return { text: `${xs.length} ${late ? "overdue" : "unpaid"} bill${xs.length === 1 ? "" : "s"}${of}: ${totals(xs.map((i) => ({ currency: i.currency, amount: i.total })))}.`, citations: list(xs) };
  }
  if (/subscription|recurring|renew/.test(q)) {
    const subs = subscriptions(s, today).filter((x) => !vendor || x.vendorId === vendor.id);
    return { text: `${subs.length} recurring charge${subs.length === 1 ? "" : "s"}${of}; ${subs.filter((x) => x.zombie).length} not reviewed lately.`, citations: subs.slice(0, 8).map((x) => ({ label: `${x.name} · ${formatMoney(x.amount, x.currency)} ${x.cadence}`, href: `/vendors/${x.vendorId}` })) };
  }
  if (/creep|went up|increase|price|more expensive/.test(q)) {
    const up = vendorStats(s, audits).filter((v) => (!vendor || v.vendor.id === vendor.id) && v.changePct !== null && v.changePct > 0).sort((a, b) => b.changePct! - a.changePct!);
    return { text: up.length ? `${up.length} vendor${up.length === 1 ? "" : "s"} charged more than usual${of}. Largest: ${up[0].vendor.name}, +${up[0].changePct}%.` : `No price rise found${of}.`, citations: up.slice(0, 6).map((v) => ({ label: `${v.vendor.name} +${v.changePct}%`, href: `/vendors/${v.vendor.id}` })) };
  }
  if (/overcharg|wrong|flag|at stake/.test(q)) {
    const t = atStakeByCurrency(s, audits).totals;
    const xs = bills.filter((i) => audits[i.id]?.findings.some((f) => !f.informational && D(f.amountAtRisk).gt(0)));
    return { text: `Possible overcharges, not confirmed (all vendors): ${totals(t.map((x) => ({ currency: x.currency, amount: x.amount })))}.`, citations: list(xs) };
  }
  if (/spen[dt]|paid|cost|total|how much/.test(q)) {
    const year = /\b20\d\d\b/.exec(q)?.[0] ?? (q.includes("last year") ? String(Number(today.slice(0, 4)) - 1) : q.includes("year") ? today.slice(0, 4) : "");
    const month = q.includes("this month") ? today.slice(0, 7) : "";
    const xs = bills.filter((i) => i.date.startsWith(month || year)).sort((a, b) => b.date.localeCompare(a.date));
    return { text: `${totals(xs.map((i) => ({ currency: i.currency, amount: i.total })))} billed${of}${month ? " this month" : year ? ` in ${year}` : " in all"}, across ${xs.length} bill${xs.length === 1 ? "" : "s"}.`, citations: list(xs) };
  }
  return { text: "I can answer about spending, overdue or unpaid bills, subscriptions, price rises, possible overcharges, disputes and money recovered.", citations: [] };
}
