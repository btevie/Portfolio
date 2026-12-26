import { fmt } from "./money";
import { REPEAT_MODIFIERS } from "./checks";
import { reconcileEob } from "./checks";
import type { Eob, MedicalFinding, ProviderBill, ProviderLine } from "./types";

/** Who sent the bill. Inferred from the provider's name when not given. */
export type ProviderRole = "facility" | "physician" | "imaging_read" | "anesthesia" | "lab" | "other";
export interface EpisodeBill { id: string; provider: string; role?: ProviderRole; bill: ProviderBill; eob?: Eob }
export interface Episode {
  id: string; currency: string;
  /** Every service date the bills cover, ascending. A stay's admit-to-discharge span counts day by day. */
  dates: string[];
  bills: EpisodeBill[];
  /** Sum of every line on every bill. */
  billedMinor: number;
  /** Sum of the balances the statements ask you to pay; bills that show none are left out, and `balanceKnown` says how many did. */
  patientBalanceMinor: number; balanceKnown: number;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const ROLE_WORDS: [ProviderRole, RegExp][] = [
  ["anesthesia", /anesth|anaesth|crna/i], ["imaging_read", /radiolog|imaging read|diagnostic read|pathology|teleradiol/i],
  ["lab", /\blab(s|oratory|oratories)?\b|diagnostics|quest|labcorp/i], ["facility", /hospital|medical center|surgery center|surgical center|outpatient|facility|clinic center|emergency dept/i],
  ["physician", /\b(md|do|dr\.?|physician|surgeon|associates|medical group|practice|cardiology|orthop|pediatric)\b/i],
];
export const inferRole = (provider: string): ProviderRole => ROLE_WORDS.find(([, re]) => re.test(provider))?.[0] ?? "other";

const addDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const MAX_SPAN_DAYS = 120;
/** Dates one bill covers: its line dates, plus each day of a stay when both admit and discharge are given. */
export function billDates(b: ProviderBill): string[] {
  const set = new Set(b.lines.map((l) => l.serviceDate).filter((d): d is string => !!d));
  if (b.admitDate && b.dischargeDate && b.admitDate <= b.dischargeDate) {
    let d = b.admitDate, n = 0;
    while (d <= b.dischargeDate && n++ < MAX_SPAN_DAYS) { set.add(d); d = addDay(d); }
  }
  return [...set].sort();
}

/**
 * Bills for one visit or stay, from different providers, grouped together: two bills belong to one episode when they share a service date
 * (same currency). Chains join, so a hospital stay that spans three days pulls in the surgeon's bill from day two and the lab from day three.
 * A bill with no dates at all stands alone: nothing says which visit it belongs to.
 */
export function groupEpisodes(bills: EpisodeBill[]): Episode[] {
  const parent = bills.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const owner = new Map<string, number>();
  const dates = bills.map((b) => billDates(b.bill));
  bills.forEach((b, i) => { for (const d of dates[i]) { const k = `${b.bill.currency}|${d}`, o = owner.get(k); if (o === undefined) owner.set(k, i); else parent[find(i)] = find(o); } });
  const groups = new Map<number, number[]>();
  bills.forEach((_, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), i]));
  return [...groups.values()].map((idx) => {
    const members = idx.map((i) => ({ ...bills[i], role: bills[i].role ?? inferRole(bills[i].provider) }));
    const ds = [...new Set(idx.flatMap((i) => dates[i]))].sort();
    const known = members.filter((m) => m.bill.patientBalanceMinor !== undefined);
    return {
      id: `episode-${members[0].bill.currency}-${ds[0] ?? members[0].id}-${members.map((m) => m.id).sort()[0]}`, currency: members[0].bill.currency, dates: ds, bills: members,
      billedMinor: sum(members.flatMap((m) => m.bill.lines.map((l) => l.amountMinor))),
      patientBalanceMinor: sum(known.map((m) => m.bill.patientBalanceMinor!)), balanceKnown: known.length,
    };
  }).sort((a, b) => (a.dates[0] ?? "~").localeCompare(b.dates[0] ?? "~") || a.id.localeCompare(b.id));
}

/** Component modifiers that make the same code legitimately appear on two providers' bills (professional vs technical part). */
const SPLIT_MODS = new Set(["26", "TC"]);
const mods = (l: ProviderLine) => (l.modifiers ?? []).map((m) => m.toUpperCase());
const distinguished = (l: ProviderLine) => mods(l).some((m) => SPLIT_MODS.has(m) || REPEAT_MODIFIERS.has(m));

/**
 * Same code, same day, on two different providers' bills, with nothing (modifier 26/TC, 76, 59 …) to say why. The first bill keeps the charge;
 * the later ones are questioned. Within a single bill the ordinary duplicate check already applies, so those repeats are not counted again.
 */
export function crossBillDuplicates(ep: Episode): MedicalFinding[] {
  const f = (n: number) => fmt(n, ep.currency), out: MedicalFinding[] = [];
  const seen = new Map<string, { bill: EpisodeBill; line: ProviderLine }[]>();
  for (const b of ep.bills) for (const l of b.bill.lines) if (l.code && l.serviceDate) { const k = `${l.code.toUpperCase()}|${l.serviceDate}`; seen.set(k, [...(seen.get(k) ?? []), { bill: b, line: l }]); }
  for (const [k, hits] of seen) {
    const firstBill = hits[0].bill.id;
    if (!hits.some((h) => h.bill.id !== firstBill)) continue; // all on one bill: the single-bill check owns it
    const later = hits.filter((h) => h.bill.id !== firstBill && !distinguished(h.line) && !distinguished(hits[0].line));
    if (!later.length) continue;
    const amount = sum(later.map((h) => h.line.amountMinor)), [code, date] = k.split("|");
    out.push({
      id: `cross-dup-${ep.id}-${k}`, kind: "cross_bill_duplicate", title: `${code} on ${date} appears on ${later.length + 1} different bills`, amountMinor: amount,
      lineIds: later.map((h) => h.line.id), lineAmounts: Object.fromEntries(later.map((h) => [h.line.id, h.line.amountMinor])),
      proof: [`First: ${hits[0].bill.provider}, ${f(hits[0].line.amountMinor)} (kept)`, ...later.map((h) => `Again: ${h.bill.provider}, ${f(h.line.amountMinor)}`), `No modifier such as 26, TC, 76 or 59 separates them; later charges ${later.map((h) => f(h.line.amountMinor)).join(" + ")} = ${f(amount)}`, "Two providers can bill the same code only for different parts of one service (for example read vs scan); ask each what its charge covers."],
    });
  }
  return out;
}

/**
 * One EOB covering several of the episode's bills. Each EOB line goes to the first bill carrying the same code (and date, when both show one).
 * What a bill asks of you is compared with the EOB lines assigned to it, and the episode's total with the EOB's whole patient responsibility.
 * EOB lines that no bill carries are listed, not charged to anyone.
 */
export function reconcileEpisodeEob(ep: Episode, eob: Eob): MedicalFinding[] {
  const f = (n: number) => fmt(n, ep.currency), out: MedicalFinding[] = [];
  const owned = new Map<string, Eob["lines"]>(), loose: Eob["lines"] = [];
  for (const e of eob.lines) {
    const hit = ep.bills.find((b) => b.bill.lines.some((l) => !!e.code && l.code?.toUpperCase() === e.code.toUpperCase() && (!l.serviceDate || !e.serviceDate || l.serviceDate === e.serviceDate)));
    if (hit) owned.set(hit.id, [...(owned.get(hit.id) ?? []), e]); else loose.push(e);
  }
  const respAll = sum(eob.lines.map((e) => e.patientRespMinor));
  let perBill = 0;
  for (const b of ep.bills) {
    const asked = b.bill.patientBalanceMinor, mine = owned.get(b.id) ?? [];
    if (asked === undefined || !mine.length) continue;
    const resp = sum(mine.map((e) => e.patientRespMinor)), excess = asked - resp;
    if (excess > 0) {
      perBill += excess;
      out.push({ id: `episode-excess-${ep.id}-${b.id}`, kind: "episode_balance_excess", title: `${b.provider} asks for more than the shared EOB says you owe`, amountMinor: excess, lineIds: [],
        proof: [`${b.provider} asks ${f(asked)}`, `EOB lines for its codes (${mine.length}) add to ${f(resp)} patient responsibility`, `${f(asked)} − ${f(resp)} = ${f(excess)} more`] });
    }
  }
  if (ep.balanceKnown === ep.bills.length && ep.patientBalanceMinor > respAll && !loose.length && perBill === 0)
    out.push({ id: `episode-total-${ep.id}`, kind: "episode_balance_excess", title: "Bills together ask for more than the EOB says you owe", amountMinor: ep.patientBalanceMinor - respAll, lineIds: [],
      proof: [`${ep.bills.length} bills ask ${ep.bills.map((b) => f(b.bill.patientBalanceMinor!)).join(" + ")} = ${f(ep.patientBalanceMinor)}`, `EOB patient responsibility = ${f(respAll)}`, `${f(ep.patientBalanceMinor)} − ${f(respAll)} = ${f(ep.patientBalanceMinor - respAll)}`] });
  if (loose.length)
    out.push({ id: `episode-loose-${ep.id}`, kind: "eob_inconsistent", title: `${loose.length} EOB line${loose.length === 1 ? "" : "s"} match no bill in this visit`, amountMinor: 0, lineIds: [],
      proof: loose.map((e) => `${e.label}${e.code ? ` (${e.code})` : ""}: you owe ${f(e.patientRespMinor)}; no provider has billed it yet or the code differs`) });
  return out;
}

/** Everything for one episode in one place: each bill's own EOB check, cross-bill repeats, and the shared EOB when there is one. */
export function auditEpisode(ep: Episode, sharedEob?: Eob): MedicalFinding[] {
  const own = ep.bills.flatMap((b) => (b.eob ? reconcileEob(b.bill, b.eob).map((x) => ({ ...x, id: `${b.id}:${x.id}` })) : []));
  return [...own, ...crossBillDuplicates(ep), ...(sharedEob ? reconcileEpisodeEob(ep, sharedEob) : [])];
}
