import { D, formatMoney } from "./audit/money";
import { daysBetween, normalizeDescription, parseISO } from "./audit/normalize";
import { addDays, cadences } from "./cash-shield";
import { creditPosition } from "./credits";
import { isOpen, type Audits } from "./data/selectors";
import { isSimulated } from "./evidence";
import { caseFigures } from "./recovery";
import { recurringSignals } from "./recurring-watch";
import type { AppState, ISODate } from "./types";

/** The guided review: what to look at, in four steps. Nothing is sent or cancelled; every action only records the person's own call. */
export const STEPS = ["Unconfirmed refunds", "Silent rate and category drift", "Subscriptions to question", "Stale custom rules"] as const;
export const REVIEW_EVERY_DAYS = 90;
/** An item marked "checked" stays away this long, unless the underlying facts change (which changes its key). */
const QUIET_DAYS = 90;

export interface HygieneLog { verified: Record<string, ISODate>; /** Subscriptions the person says they stopped, keyed `vendorId|currency`. */ paused: Record<string, ISODate>; lastDone?: ISODate }
export const emptyHygiene = (): HygieneLog => ({ verified: {}, paused: {} });
export function parseHygiene(raw: string): HygieneLog {
  try {
    const p = JSON.parse(raw || "{}") as Partial<HygieneLog>;
    const dates = (r: unknown) => Object.fromEntries(Object.entries(r && typeof r === "object" ? r : {}).filter((e): e is [string, string] => typeof e[1] === "string" && parseISO(e[1]) !== null));
    return { verified: dates(p.verified), paused: dates(p.paused), ...(typeof p.lastDone === "string" && parseISO(p.lastDone) !== null ? { lastDone: p.lastDone } : {}) };
  } catch { return emptyHygiene(); }
}
export const reviewDue = (log: HygieneLog, today: ISODate) => !log.lastDone || addDays(log.lastDone, REVIEW_EVERY_DAYS) <= today;

export interface HygieneItem {
  key: string; step: 0 | 1 | 2 | 3; title: string; detail: string; href: string;
  /** What "dispute" or "chase" applies to. */
  caseId?: string; disputeHref?: string; vendorId?: string; pauseKey?: string; paused?: boolean; exceptionId?: string; rateId?: string;
}

export function hygieneItems(state: AppState, audits: Audits, log: HygieneLog, today: ISODate): HygieneItem[] {
  const out: HygieneItem[] = [];
  const name = (id: string) => state.vendors.find((v) => v.id === id)?.name ?? "Unknown vendor";
  const invoices = state.invoices.filter((i) => !isSimulated(i));

  for (const r of state.recovery) {
    const f = caseFigures(r);
    if (r.status === "dismissed" || r.status === "flagged" || !f.outstanding.gt(0)) continue;
    out.push({ key: `case:${r.id}:${r.status}:${f.outstanding.toFixed(2)}`, step: 0, title: `${r.vendorName}: ${formatMoney(f.outstanding, r.currency)} not yet confirmed`, detail: r.title, href: "/disputes", caseId: r.id });
  }
  for (const c of invoices.filter((i) => i.isCredit)) {
    const left = creditPosition(state, c).remaining;
    if (left.gt(0)) out.push({ key: `credit:${c.id}:${left.toFixed(2)}`, step: 0, title: `${c.vendorName}: credit of ${formatMoney(left, c.currency)} not seen yet`, detail: `Credit note ${c.number}. Check your statement.`, href: `/invoices/${c.id}` });
  }

  const latest = (vendorId: string, currency: string) => invoices.filter((i) => i.vendorId === vendorId && i.currency === currency && !i.isCredit).sort((a, b) => b.date.localeCompare(a.date))[0];
  const signals = recurringSignals(invoices, today);
  for (const s of signals.filter((x) => x.kind === "creep")) {
    const l = latest(s.vendorId, s.currency);
    out.push({ key: `creep:${l?.id}`, step: 1, title: `${s.vendorName}: ${s.headline}`, detail: s.detail, href: `/vendors/${s.vendorId}`, disputeHref: l && `/invoices/${l.id}`, vendorId: s.vendorId });
  }
  for (const i of invoices) {
    const open = (audits[i.id]?.findings ?? []).filter((f) => ["price_history", "contract_rate", "unexpected_fee"].includes(f.ruleId) && !f.informational && isOpen(state, f, audits));
    if (open.length) out.push({ key: `drift:${open.map((f) => `${f.id}@${f.expected}/${f.actual}`).sort().join(",")}`, step: 1, title: `${i.vendorName}: ${open[0].title}`, detail: `Invoice ${i.number}${open.length > 1 ? `, ${open.length} findings` : ""}.`, href: `/invoices/${i.id}`, disputeHref: `/invoices/${i.id}`, vendorId: i.vendorId });
  }

  for (const c of cadences(invoices)) {
    const flags = signals.filter((s) => s.vendorId === c.vendorId && s.currency === c.currency && (s.kind === "ghost_seats" || s.kind === "missing" || s.kind === "double"));
    const overlap = signals.find((s) => s.kind === "overlap" && s.vendorName.includes(c.vendorName));
    const yearly = D(c.last.total).times(12 / c.months);
    const paused = log.paused[c.key];
    const billedSince = paused !== undefined && c.last.date > paused;
    out.push({ key: `sub:${c.key}:${c.last.id}`, step: 2, title: `${c.vendorName}: about ${formatMoney(yearly, c.currency)} a year`, detail: [billedSince ? "Billed again after you marked it stopped." : paused ? "You marked this stopped." : "Still worth it?", ...flags.map((f) => f.headline), ...(overlap ? [overlap.headline] : [])].join(" · "), href: `/vendors/${c.vendorId}`, vendorId: c.vendorId, pauseKey: c.key, paused: paused !== undefined });
  }

  const age = (d: ISODate) => daysBetween(parseISO(d) ?? 0, parseISO(today)!);
  for (const e of state.settings.exceptions) {
    const expired = !!e.expiresOn && e.expiresOn < today;
    if (expired || age(e.createdAt) >= QUIET_DAYS) out.push({ key: `ex:${e.id}:${expired ? "expired" : "stale"}`, step: 3, title: `${name(e.vendorId)}: ${e.ruleId.replace(/_/g, " ")} check is switched off`, detail: expired ? `Expired ${e.expiresOn}.` : `Set ${age(e.createdAt)} days ago${e.reason ? `: ${e.reason}` : ""}.`, href: `/vendors/${e.vendorId}`, exceptionId: e.id });
  }
  for (const r of state.contractRates) {
    const used = invoices.some((i) => i.vendorId === r.vendorId && age(i.date) <= 365 && i.currency === r.currency && i.lineItems.some((l) => { const m = normalizeDescription(r.match); return m !== "" && normalizeDescription(l.description).includes(m); }));
    if (!used) out.push({ key: `rate:${r.id}:${r.unitPrice}:${r.currency}:${r.unit}`, step: 3, title: `${name(r.vendorId)}: agreed rate "${r.match}" matched nothing in a year`, detail: `${formatMoney(r.unitPrice, r.currency)} per ${r.unit}.`, href: `/vendors/${r.vendorId}`, rateId: r.id });
  }

  return out.filter((x) => { const v = log.verified[x.key]; return !v || addDays(v, QUIET_DAYS) <= today; });
}
