import { parseISO } from "../audit/normalize";
import { MAX_PAYLOADS, MAX_PAYLOAD_CHARS, NICHE_PACKS, type NichePackId, type NicheTerms, type PayloadKind, type StructuredPayload } from "./types";

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const amt = (x: unknown): x is string => typeof x === "string" && /^\d{1,9}(\.\d{1,6})?$/.test(x);
const words = (x: unknown, max = 20): string[] | undefined => (Array.isArray(x) && x.length <= max && x.every((w) => typeof w === "string" && w.length > 0 && w.length <= 40) ? (x as string[]) : undefined);
const packs = (x: unknown): NichePackId[] | undefined => (Array.isArray(x) ? [...new Set(x.filter((p): p is NichePackId => (NICHE_PACKS as readonly unknown[]).includes(p)))] : undefined);
const int = (x: unknown, max: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= max;
const date = (x: unknown): x is string => typeof x === "string" && parseISO(x) !== null;
const pctStr = (x: unknown): x is string => typeof x === "string" && /^\d{1,3}(\.\d{1,2})?$/.test(x);

/** "1,250.00" as "1250.00": a well-formed thousands comma is dropped, anything else is left for the amount check to reject. */
const plain = (x: unknown): unknown => (typeof x === "string" && /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(x.trim()) ? x.trim().replace(/,/g, "") : x);

/** Terms read from storage or a backup: every piece is checked, and a malformed piece is left out rather than trusted. `dropped` names each field that was present but rejected. */
export function cleanNicheTermsReport(raw: unknown): { terms: NicheTerms | undefined; dropped: string[] } {
  const dropped: string[] = [];
  if (!isObj(raw)) return { terms: undefined, dropped };
  const out: NicheTerms = {};
  // Keep a value when it passes; otherwise note the field when something was actually there.
  const keep = <T,>(name: string, v: unknown, ok: boolean, set: (v: T) => void) => { if (ok) set(v as T); else if (v !== undefined && v !== null && v !== "") dropped.push(name); };
  const p = packs(raw.packs), off = packs(raw.off);
  if (p?.length) out.packs = p;
  if (off?.length) out.off = off;
  if (isObj(raw.usage)) {
    const u = raw.usage, o: NonNullable<NicheTerms["usage"]> = {};
    const pb = plain(u.prepaidBalance), pu = plain(u.prepaidUnits);
    keep<string>("usage.prepaidBalance", pb, amt(pb), (v) => (o.prepaidBalance = v));
    keep<string>("usage.prepaidUnits", pu, amt(pu), (v) => (o.prepaidUnits = v));
    keep<number>("usage.jumpPct", u.jumpPct, int(u.jumpPct, 10_000), (v) => (o.jumpPct = v));
    keep<number>("usage.jumpMin", u.jumpMin, int(u.jumpMin, 1_000_000), (v) => (o.jumpMin = v));
    keep<boolean>("usage.retroactiveAllowed", u.retroactiveAllowed, typeof u.retroactiveAllowed === "boolean", (v) => (o.retroactiveAllowed = v));
    if (Object.keys(o).length) out.usage = o;
  }
  if (isObj(raw.logistics)) {
    const l = raw.logistics, o: NonNullable<NicheTerms["logistics"]> = {};
    keep<number>("logistics.freeDays", l.freeDays, int(l.freeDays, 3650), (v) => (o.freeDays = v));
    keep<boolean>("logistics.countStartDay", l.countStartDay, typeof l.countStartDay === "boolean", (v) => (o.countStartDay = v));
    keep<boolean>("logistics.skipWeekends", l.skipWeekends, typeof l.skipWeekends === "boolean", (v) => (o.skipWeekends = v));
    keep<string[]>("logistics.skipDates", l.skipDates, Array.isArray(l.skipDates) && l.skipDates.length <= 400 && l.skipDates.every(date), (v) => (o.skipDates = v));
    const tiers = Array.isArray(l.tiers) ? l.tiers.map((t) => (isObj(t) ? { ...t, rate: plain(t.rate) } : t)) : l.tiers;
    keep<Obj[]>("logistics.tiers", tiers, Array.isArray(tiers) && tiers.length > 0 && tiers.length <= 20 && tiers.every((t) => isObj(t) && int(t.fromDay, 3650) && t.fromDay >= 1 && (t.toDay === undefined || (int(t.toDay, 3650) && t.toDay >= t.fromDay)) && amt(t.rate)), (v) => (o.tiers = v.map((t) => ({ fromDay: t.fromDay as number, ...(t.toDay !== undefined ? { toDay: t.toDay as number } : {}), rate: t.rate as string }))));
    if (isObj(l.charter)) {
      const c = l.charter, k: NonNullable<NonNullable<NicheTerms["logistics"]>["charter"]> = {};
      const br = plain(c.blockHourRate);
      keep<string>("logistics.charter.blockHourRate", br, amt(br), (v) => (k.blockHourRate = v));
      keep<string[]>("logistics.charter.passThrough", c.passThrough, !!words(c.passThrough), (v) => (k.passThrough = v));
      keep<string[]>("logistics.charter.included", c.included, !!words(c.included), (v) => (k.included = v));
      keep<string>("logistics.charter.markupCapPct", c.markupCapPct, pctStr(c.markupCapPct), (v) => (k.markupCapPct = v));
      if (Object.keys(k).length) o.charter = k;
    }
    if (Object.keys(o).length) out.logistics = o;
  }
  if (isObj(raw.hospitality)) {
    const h = raw.hospitality, o: NonNullable<NicheTerms["hospitality"]> = {};
    keep<string>("hospitality.country", h.country, typeof h.country === "string" && /^[A-Za-z]{2}$/.test(h.country), (v) => (o.country = v.toUpperCase()));
    if (Array.isArray(h.vatRates) && h.vatRates.length <= 60) {
      const rows = h.vatRates.filter((r): r is Obj => isObj(r) && ["accommodation", "food", "drink"].includes(r.kind as string) && (r.from === undefined || date(r.from)) && (r.to === undefined || date(r.to)) && Array.isArray(r.rates) && r.rates.length > 0 && r.rates.length <= 6 && r.rates.every(pctStr));
      if (rows.length < h.vatRates.length) dropped.push("hospitality.vatRates");
      if (rows.length) o.vatRates = rows.map((r) => ({ kind: r.kind as "accommodation" | "food" | "drink", ...(r.from ? { from: r.from as string } : {}), ...(r.to ? { to: r.to as string } : {}), rates: r.rates as string[] }));
    } else if (h.vatRates !== undefined) dropped.push("hospitality.vatRates");
    if (Object.keys(o).length) out.hospitality = o;
  }
  return { terms: Object.keys(out).length ? out : undefined, dropped };
}

export function cleanNicheTerms(raw: unknown): NicheTerms | undefined { return cleanNicheTermsReport(raw).terms; }

const KINDS: readonly PayloadKind[] = ["swiss-qr", "iso20022", "einvoice"];
/** Payload files kept with a bill: right kind, bounded size, at most a few. */
export function cleanPayloads(raw: unknown): StructuredPayload[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const ok = raw.filter((p): p is Obj => isObj(p) && (KINDS as readonly unknown[]).includes(p.kind) && typeof p.text === "string" && p.text.length > 0 && p.text.length <= MAX_PAYLOAD_CHARS && (p.name === undefined || (typeof p.name === "string" && p.name.length <= 200))).slice(0, MAX_PAYLOADS);
  return ok.length ? ok.map((p) => ({ kind: p.kind as PayloadKind, text: p.text as string, ...(p.name ? { name: p.name as string } : {}) })) : undefined;
}
