import { D, Decimal } from "./money";
import { parseISO } from "./normalize";
import { parseContractText, subtractCalendarMonths } from "./contract-parser";
import type { VendorContract } from "../types";

/** What a contract clause says, with the sentence it came from so the person can check it. Nothing here is legal advice. */
export interface Clause<T> { value: T; source: string }

export type EarlyTermination =
  | { kind: "flat"; amountCents: number }
  | { kind: "remaining_fees" }
  | { kind: "percent_remaining"; pct: string }
  | { kind: "months_of_fees"; months: number };

export interface PriceHike {
  /** "unilateral": the vendor may change prices on its own. "capped": only up to a stated cap. "indexed": by an index such as CPI. */
  kind: "unilateral" | "capped" | "indexed";
  /** Days of notice the vendor must give before a rise, when stated. */
  noticeDays?: number;
  /** The contract itself lets you leave without penalty after a rise. */
  exitRight: boolean;
  /** Days after the notice within which that exit must be used, when stated. */
  exitWindowDays?: number;
}

export interface ContractScan {
  autoRenew?: Clause<{ termMonths?: number }>;
  lockInMonths?: Clause<number>;
  renewalDate?: string;
  notice?: Clause<{ days?: number; months?: number }>;
  /** Last day to cancel: renewal date minus the notice. This is the date the Renewal Airlock counts down to. */
  cancelBy?: string;
  earlyTermination?: Clause<EarlyTermination>;
  priceHike?: Clause<PriceHike>;
  upliftCapPct?: string;
  strictNoticeMethod?: Clause<string>;
  gotchas: { id: string; severity: "low" | "medium" | "high"; title: string; detail: string }[];
  /** Clauses looked for and not recognised, so a blank result is never read as "none exist". */
  notFound: string[];
  /** Two different values for one term (for example two notice periods): read the contract, the scan cannot tell which applies. */
  conflicts: string[];
}

const WORDS: Record<string, number> = { one: 1, een: 1, één: 1, two: 2, twee: 2, three: 3, drie: 3, four: 4, vier: 4, six: 6, zes: 6, twelve: 12, twaalf: 12, twenty: 20, "twenty-four": 24, "thirty-six": 36 };
const num = (s: string): number | null => { const t = s.toLowerCase().trim(); if (/^\d+$/.test(t)) return Number(t); return WORDS[t] ?? null; };
const NUM = "(\\d{1,3}|one|een|één|two|twee|three|drie|four|vier|six|zes|twelve|twaalf|twenty-four|thirty-six)";
const UNIT = "(day|days|dag|dagen|week|weeks|weken|month|months|maand|maanden|year|years|jaar|jaren)";
const toMonths = (n: number, u: string): number | null => /^(month|maand)/i.test(u) ? n : /^(year|jaar)/i.test(u) ? n * 12 : null;
const toDays = (n: number, u: string): number | null => /^(day|dag)/i.test(u) ? n : /^(week|weken)/i.test(u) ? n * 7 : /^(month|maand)/i.test(u) ? null : null;

function sentence(text: string, at: number): string {
  let a = at, b = at;
  while (a > 0 && !/[.!?\n]/.test(text[a - 1])) a--;
  while (b < text.length && !/[!?\n]/.test(text[b]) && !(text[b] === "." && !/\d/.test(text[b + 1] ?? ""))) b++;
  const s = text.slice(a, Math.min(b + 1, text.length)).trim();
  return s.length > 260 ? `${s.slice(0, 257)}...` : s;
}
const around = (text: string, at: number, after = 0) => { const s = sentence(text, at); if (!after) return s; const next = text.slice(at + s.length, at + s.length + after); return `${s} ${next.split(/[!?\n]|\.\s/)[0]}`.trim(); };

const parseAmount = (s: string): Decimal => D(s.replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
const toCentsD = (d: Decimal) => d.times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();

/** Extracts the clauses that decide whether a contract is a trap: lock-in, auto-renewal, notice, early-exit fee and one-sided price rises. EN and NL. */
export function scanContract(raw: string): ContractScan {
  const text = raw.replace(/\s+/g, " ").trim();
  const out: ContractScan = { gotchas: [], notFound: [], conflicts: [] };
  if (!text) return out;
  const base = parseContractText(text);

  // Auto-renewal and the length of each renewal.
  const auto = /(automatic(?:ally)?|auto)[- ]?(?:renew|extend)\w*|tacit(?:ly)?\s+(?:renew|extend)\w*|stilzwijgend\s+(?:verlengd|voortgezet|verlengt)|automatisch\s+(?:verlengd|verlengt|voortgezet)|(?:renews?|extends?)\s+automatically/i.exec(text);
  if (auto) {
    const near = text.slice(auto.index, auto.index + 220);
    const t = new RegExp(`(?:for|with|by|voor|met|telkens|successive|consecutive|periods? of|termijn van|periode van)\\s+(?:successive\\s+|consecutive\\s+|telkens\\s+)?(?:periods?\\s+of\\s+|termijn\\s+van\\s+|periode\\s+van\\s+)?${NUM}[- ]${UNIT}`, "i").exec(near);
    const months = t ? toMonths(num(t[1]) ?? 0, t[2]) : null;
    out.autoRenew = { value: { termMonths: months && months > 0 ? months : undefined }, source: around(text, auto.index) };
  }

  // Lock-in (minimum or initial term).
  const lock = new RegExp(`(?:minimum|initial|minimale|eerste|contract)\\s*(?:term|period|duration|looptijd|termijn|contractduur)\\s*(?:of|van|is|:)?\\s*(?:de\\s+)?${NUM}[- ]${UNIT}|${NUM}[- ]${UNIT}\\s+(?:minimum|initial|contract|lock-?in|commitment|looptijd)|(?:lock-?in|commitment|binding)\\s+(?:period\\s+)?(?:of\\s+)?${NUM}[- ]${UNIT}`, "i").exec(text);
  if (lock) {
    const g = lock.slice(1);
    for (let k = 0; k < g.length; k += 2) if (g[k]) { const m = toMonths(num(g[k]) ?? 0, g[k + 1]); if (m) out.lockInMonths = { value: m, source: around(text, lock.index) }; break; }
  }

  out.renewalDate = base.renewalDate;
  out.upliftCapPct = base.upliftCapPct;
  const noticeDays = base.noticeDays, noticeMonths = base.noticeMonths;
  if (noticeDays !== undefined || noticeMonths !== undefined) {
    out.notice = { value: { days: noticeDays, months: noticeMonths }, source: base.sources?.noticeDays ?? "" };
  } else {
    const n = new RegExp(`${NUM}[- ]${UNIT}(?:'s)?\\s+(?:prior\\s+|advance\\s+)?(?:written\\s+)?notice|notice\\s+(?:period\\s+)?of\\s+${NUM}[- ]${UNIT}|opzegtermijn\\s+(?:van\\s+)?${NUM}[- ]${UNIT}`, "i").exec(text);
    if (n) { const g = n.slice(1); for (let k = 0; k < g.length; k += 2) if (g[k]) { const v = num(g[k]) ?? 0; out.notice = { value: { days: toDays(v, g[k + 1]) ?? undefined, months: toMonths(v, g[k + 1]) ?? undefined }, source: around(text, n.index) }; break; } }
  }
  // Last day to cancel, with exact calendar-month arithmetic.
  if (out.renewalDate && out.notice) {
    const { days, months } = out.notice.value;
    out.cancelBy = months !== undefined ? subtractCalendarMonths(out.renewalDate, months) : days !== undefined ? new Date(Date.parse(`${out.renewalDate}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10) : undefined;
  }

  const method = /(?:registered|certified)\s+(?:mail|letter|post)|aangetekend(?:e)?\s+(?:brief|post)?|by\s+post\s+only|in\s+writing\s+only|uitsluitend\s+schriftelijk/i.exec(text);
  if (method) out.strictNoticeMethod = { value: method[0], source: around(text, method.index) };

  // Early-termination fee.
  const cur = "(?:€|eur|euro|\\$|usd|£|gbp)?\\s*";
  const amt = "(\\d[\\d.,\\s]*\\d|\\d)";
  const etfHead = /(early[- ]termination|tussentijdse (?:opzegging|beëindiging)|termination (?:fee|charge)|cancell?ation (?:fee|charge)|opzegvergoeding|annuleringskosten|vergoeding bij (?:vroegtijdige )?(?:beëindiging|opzegging)|restant van de looptijd|remaining (?:term|months|fees|payments|contract))/i.exec(text);
  if (etfHead) {
    const win = text.slice(Math.max(0, etfHead.index - 40), etfHead.index + 260);
    let v: EarlyTermination | null = null;
    const pct = new RegExp(`(\\d{1,3}(?:[.,]\\d{1,2})?)\\s*%\\s+(?:of\\s+)?(?:the\\s+|de\\s+)?(?:remaining|outstanding|resterende|openstaande)`, "i").exec(win);
    const months = new RegExp(`${NUM}\\s+(?:months?|maand(?:en)?)(?:'|’s)?\\s+(?:of\\s+|aan\\s+)?(?:the\\s+)?(?:fees?|charges?|subscription|abonnement|kosten)`, "i").exec(win);
    const flat = new RegExp(`(?:fee|charge|vergoeding|kosten|boete)\\s+(?:of|van|is|:|equal to)\\s*${cur}${amt}`, "i").exec(win);
    if (pct) v = D(pct[1].replace(",", ".")).eq(100) ? { kind: "remaining_fees" } : { kind: "percent_remaining", pct: D(pct[1].replace(",", ".")).toString() };
    else if (months && num(months[1])) v = { kind: "months_of_fees", months: num(months[1])! };
    else if (flat && parseAmount(flat[1]).gt(0)) v = { kind: "flat", amountCents: toCentsD(parseAmount(flat[1])) };
    else if (/remaining\s+(?:term|months|fees|payments|contract)|restant van de looptijd|resterende (?:maanden|looptijd)|(?:all|alle)\s+(?:remaining|resterende)/i.test(win)) v = { kind: "remaining_fees" };
    if (v) out.earlyTermination = { value: v, source: around(text, etfHead.index, 120) };
  }

  // Price changes during the term.
  const hikeRe = /(?:reserves?\s+the\s+right|has\s+the\s+right|may|can|kan|mag|behoudt\s+zich\s+het\s+recht\s+voor|is\s+gerechtigd)[^.]{0,80}?(?:change|adjust|increase|raise|amend|vary|wijzig\w*|aanpass\w*|verhog\w*|verander\w*)[^.]{0,50}?(?:price|prices|fees|rates|charges|pricing|tarieven?|prijzen|prijs|tarif)/i;
  const hike = hikeRe.exec(text) ?? /(?:behoudt\s+zich\s+het\s+recht\s+voor|reserves?\s+the\s+right)[^.]{0,40}?(?:de\s+|the\s+|its\s+)?(?:tarieven|prijzen|prijs|prices|fees|rates)[^.]{0,30}?(?:te\s+)?(?:wijzig|aanpass|verhog|change|adjust|increase)/i.exec(text) ?? /(?:price|prices|fees|rates|charges|tarieven|prijzen)[^.]{0,40}?(?:may be|can be|kunnen|worden)\s+(?:changed|adjusted|increased|raised|gewijzigd|aangepast|verhoogd)/i.exec(text);
  if (hike) {
    const sent = around(text, hike.index, 260);
    const indexed = /\b(cpi|consumer price|inflation|index(?:ation|atie)?|inflatie|consumentenprijs)\b/i.test(sent);
    const capped = out.upliftCapPct !== undefined && /\b(max|maximum|cap|capped|not more than|niet meer dan|maximaal)\b/i.test(sent);
    const nd = new RegExp(`${NUM}[- ]${UNIT}\\s+(?:prior\\s+|advance\\s+|written\\s+)*(?:written\\s+)?(?:notice|kennisgeving|vooraf)|(?:notice|notify|inform|kennisgeving|informeren)[^.]{0,40}?${NUM}[- ]${UNIT}`, "i").exec(sent);
    let noticeD: number | undefined;
    if (nd) { const g = nd.slice(1); for (let k = 0; k < g.length; k += 2) if (g[k]) { const v = num(g[k]) ?? 0; noticeD = toDays(v, g[k + 1]) ?? (toMonths(v, g[k + 1]) ? toMonths(v, g[k + 1])! * 30 : undefined); break; } }
    const after = text.slice(hike.index, hike.index + 520);
    const exit = /(?:terminate|cancel|end|withdraw|opzeggen|ontbinden|beëindigen|opzegging)[^.]{0,90}?(?:without (?:penalty|fee|charge|cost)|free of charge|kosteloos|zonder (?:boete|kosten|opzegvergoeding|vergoeding))|(?:right to (?:terminate|cancel|object)|recht om (?:op te zeggen|te ontbinden))/i.exec(after);
    const ew = exit ? new RegExp(`within\\s+${NUM}\\s+${UNIT}|binnen\\s+${NUM}\\s+${UNIT}`, "i").exec(after) : null;
    const kind: PriceHike["kind"] = capped ? "capped" : indexed ? "indexed" : "unilateral";
    out.priceHike = { value: { kind, noticeDays: noticeD, exitRight: !!exit, exitWindowDays: ew ? toDays(num(ew[1] ?? ew[3]) ?? 0, ew[2] ?? ew[4]) ?? undefined : undefined }, source: sent };
  }

  // The traps worth a person's attention.
  const g = out.gotchas;
  if (out.autoRenew) g.push({ id: "auto-renew", severity: (out.autoRenew.value.termMonths ?? 12) >= 12 ? "high" : "medium", title: out.autoRenew.value.termMonths ? `Renews by itself for ${out.autoRenew.value.termMonths} months` : "Renews by itself", detail: `Miss the notice date and you are bound again. "${out.autoRenew.source}"` });
  if (out.lockInMonths && out.lockInMonths.value > 12) g.push({ id: "lock-in", severity: "medium", title: `${out.lockInMonths.value}-month lock-in`, detail: `You cannot leave cheaply before ${out.lockInMonths.value} months. "${out.lockInMonths.source}"` });
  const nd = out.notice ? (out.notice.value.days ?? (out.notice.value.months ?? 0) * 30) : 0;
  if (nd > 60) g.push({ id: "long-notice", severity: "medium", title: `${out.notice!.value.months ? `${out.notice!.value.months} months` : `${out.notice!.value.days} days`} notice to cancel`, detail: "A long notice window means the cancel-by date arrives early. Put it in your calendar." });
  if (out.strictNoticeMethod) g.push({ id: "notice-method", severity: "medium", title: "Cancellation only in a set form", detail: `A cancellation that does not follow the method may not count: "${out.strictNoticeMethod.source}"` });
  if (out.earlyTermination) g.push({ id: "etf", severity: "high", title: "Early-termination fee", detail: `Leaving early costs money. "${out.earlyTermination.source}"` });
  if (out.priceHike?.value.kind === "unilateral") g.push({ id: "unilateral-hike", severity: out.priceHike.value.exitRight ? "medium" : "high", title: out.priceHike.value.exitRight ? "The vendor may raise prices, but you may leave" : "The vendor may raise prices on its own and no free exit is stated", detail: `"${out.priceHike.source}" Many countries give you a way out of a one-sided price rise; check the rules where you live.` });
  const found: [string, unknown][] = [["auto-renewal", out.autoRenew], ["lock-in or minimum term", out.lockInMonths], ["renewal or end date", out.renewalDate], ["notice period", out.notice], ["early-termination fee", out.earlyTermination], ["price-change clause", out.priceHike]];
  out.notFound = found.filter(([, v]) => !v).map(([k]) => k);
  // Several different notice periods or dates in one text: the first is used, the person is told.
  const noticeRe = new RegExp(`${NUM}[- ]${UNIT}(?:'s)?\\s+(?:prior\\s+|advance\\s+)?(?:written\\s+)?notice|notice\\s+(?:period\\s+)?of\\s+${NUM}[- ]${UNIT}|opzegtermijn\\s+(?:van\\s+)?${NUM}[- ]${UNIT}`, "gi");
  const notices = new Set([...text.matchAll(noticeRe)].map((m) => { const g = m.slice(1); const k = [0, 2, 4].find((i) => g[i]) ?? 0; return `${g[k]} ${g[k + 1].toLowerCase()}`; }));
  if (notices.size > 1) out.conflicts.push(`Different notice periods appear: ${[...notices].join(" and ")}. Overbill used the first it could place.`);
  const dates = new Set(found.length ? [...text.matchAll(/(?:renew\w*|verleng\w*|expir\w*|end\s+date|einddatum)[^.]{0,40}?(\d{4}-\d{2}-\d{2})/gi)].map((m) => m[1]) : []);
  if (dates.size > 1) out.conflicts.push(`Different renewal or end dates appear: ${[...dates].join(" and ")}.`);
  return out;
}

/** Fee for leaving `monthsRemaining` months early, to the cent. Returns null when the clause needs a monthly fee that was not given. */
export function earlyTerminationCents(et: EarlyTermination, monthlyFeeCents: number | null, monthsRemaining: number): number | null {
  if (et.kind === "flat") return et.amountCents;
  if (monthlyFeeCents === null) return null;
  const left = Math.max(0, monthsRemaining), fee = D(monthlyFeeCents);
  if (et.kind === "remaining_fees") return toCentsD(fee.times(left).div(100));
  if (et.kind === "percent_remaining") return toCentsD(fee.times(left).times(D(et.pct)).div(100).div(100));
  return toCentsD(fee.times(Math.min(et.months, left)).div(100));
}

/** Whole calendar months from `from` to `to` (a part month counts as a full month: the vendor will bill it). */
export function monthsRemaining(from: string, to: string): number {
  const a = parseISO(from), b = parseISO(to);
  if (a === null || b === null || b <= a) return 0;
  const x = new Date(a), y = new Date(b);
  let m = (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + y.getUTCMonth() - x.getUTCMonth();
  if (y.getUTCDate() > x.getUTCDate()) m += 1;
  return Math.max(0, m);
}

export interface HikeExit {
  /** The contract states a free exit after a price rise. */
  contractual: boolean;
  /** Last day to use it, when the contract (or notice) gives a window. */
  exerciseBy?: string;
  message: string;
}

/** Extraordinary termination after a mid-term price rise: whether the contract offers an exit and by when to use it. */
export function priceHikeExit(scan: ContractScan, hike: { announcedOn: string; effectiveOn: string }): HikeExit | null {
  const h = scan.priceHike?.value;
  if (!h) return null;
  if (h.kind === "capped" && scan.upliftCapPct) return { contractual: false, message: `Rises are capped at ${scan.upliftCapPct}%. A bigger rise breaks the contract: dispute it instead of leaving.` };
  const a = parseISO(hike.announcedOn);
  if (a === null || parseISO(hike.effectiveOn) === null) return null;
  const by = h.exitWindowDays !== undefined ? new Date(a + h.exitWindowDays * 86_400_000).toISOString().slice(0, 10) : hike.effectiveOn;
  if (h.exitRight) return { contractual: true, exerciseBy: by, message: `The contract lets you leave without penalty after a price rise. Use it by ${by}${h.exitWindowDays === undefined ? " (the day the rise takes effect, to be safe)" : ""}.` };
  const short = h.noticeDays !== undefined && parseISO(hike.effectiveOn)! - a < h.noticeDays * 86_400_000;
  return { contractual: false, exerciseBy: by, message: `No free exit is written into the contract${short ? ", and the vendor gave less notice than it promised" : ""}. Many countries give a statutory right to leave after a one-sided price rise: check yours and act before ${by}.` };
}

/** The part of a scan the vendor record can hold. Saving it feeds the Renewal Airlock (the cancel-by countdown) and the price-cap check. */
export function contractPatch(scan: ContractScan): Partial<VendorContract> {
  const out: Partial<VendorContract> = {};
  if (scan.renewalDate) out.renewalDate = scan.renewalDate;
  if (scan.renewalDate && scan.cancelBy && scan.cancelBy <= scan.renewalDate) out.noticeDays = Math.round((Date.parse(`${scan.renewalDate}T00:00:00Z`) - Date.parse(`${scan.cancelBy}T00:00:00Z`)) / 86_400_000);
  else if (scan.notice?.value.days !== undefined) out.noticeDays = scan.notice.value.days;
  if (scan.upliftCapPct) out.upliftCapPct = scan.upliftCapPct;
  return out;
}
