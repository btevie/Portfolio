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

/** Terms read from storage or a backup: every piece is checked, and a malformed piece is left out rather than trusted. */
export function cleanNicheTerms(raw: unknown): NicheTerms | undefined {
  if (!isObj(raw)) return undefined;
  const out: NicheTerms = {};
  const p = packs(raw.packs), off = packs(raw.off);
  if (p?.length) out.packs = p;
  if (off?.length) out.off = off;
  if (isObj(raw.usage)) {
    const u = raw.usage, o: NonNullable<NicheTerms["usage"]> = {};
    if (amt(u.prepaidBalance)) o.prepaidBalance = u.prepaidBalance;
    if (amt(u.prepaidUnits)) o.prepaidUnits = u.prepaidUnits;
    if (int(u.jumpPct, 10_000)) o.jumpPct = u.jumpPct;
    if (int(u.jumpMin, 1_000_000)) o.jumpMin = u.jumpMin;
    if (typeof u.retroactiveAllowed === "boolean") o.retroactiveAllowed = u.retroactiveAllowed;
    if (Object.keys(o).length) out.usage = o;
  }
  if (isObj(raw.logistics)) {
    const l = raw.logistics, o: NonNullable<NicheTerms["logistics"]> = {};
    if (int(l.freeDays, 3650)) o.freeDays = l.freeDays;
    if (typeof l.countStartDay === "boolean") o.countStartDay = l.countStartDay;
    if (typeof l.skipWeekends === "boolean") o.skipWeekends = l.skipWeekends;
    if (Array.isArray(l.skipDates) && l.skipDates.length <= 400 && l.skipDates.every(date)) o.skipDates = l.skipDates as string[];
    if (Array.isArray(l.tiers) && l.tiers.length > 0 && l.tiers.length <= 20 && l.tiers.every((t) => isObj(t) && int(t.fromDay, 3650) && t.fromDay >= 1 && (t.toDay === undefined || (int(t.toDay, 3650) && t.toDay >= t.fromDay)) && amt(t.rate))) o.tiers = (l.tiers as Obj[]).map((t) => ({ fromDay: t.fromDay as number, ...(t.toDay !== undefined ? { toDay: t.toDay as number } : {}), rate: t.rate as string }));
    if (isObj(l.charter)) {
      const c = l.charter, k: NonNullable<NonNullable<NicheTerms["logistics"]>["charter"]> = {};
      if (amt(c.blockHourRate)) k.blockHourRate = c.blockHourRate;
      if (words(c.passThrough)) k.passThrough = words(c.passThrough);
      if (words(c.included)) k.included = words(c.included);
      if (pctStr(c.markupCapPct)) k.markupCapPct = c.markupCapPct;
      if (Object.keys(k).length) o.charter = k;
    }
    if (Object.keys(o).length) out.logistics = o;
  }
  if (isObj(raw.hospitality)) {
    const h = raw.hospitality, o: NonNullable<NicheTerms["hospitality"]> = {};
    if (typeof h.country === "string" && /^[A-Za-z]{2}$/.test(h.country)) o.country = h.country.toUpperCase();
    if (Array.isArray(h.vatRates) && h.vatRates.length <= 60) {
      const rows = h.vatRates.filter((r): r is Obj => isObj(r) && ["accommodation", "food", "drink"].includes(r.kind as string) && (r.from === undefined || date(r.from)) && (r.to === undefined || date(r.to)) && Array.isArray(r.rates) && r.rates.length > 0 && r.rates.length <= 6 && r.rates.every(pctStr));
      if (rows.length) o.vatRates = rows.map((r) => ({ kind: r.kind as "accommodation" | "food" | "drink", ...(r.from ? { from: r.from as string } : {}), ...(r.to ? { to: r.to as string } : {}), rates: r.rates as string[] }));
    }
    if (Object.keys(o).length) out.hospitality = o;
  }
  return Object.keys(out).length ? out : undefined;
}

const KINDS: readonly PayloadKind[] = ["swiss-qr", "iso20022", "einvoice"];
/** Payload files kept with a bill: right kind, bounded size, at most a few. */
export function cleanPayloads(raw: unknown): StructuredPayload[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const ok = raw.filter((p): p is Obj => isObj(p) && (KINDS as readonly unknown[]).includes(p.kind) && typeof p.text === "string" && p.text.length > 0 && p.text.length <= MAX_PAYLOAD_CHARS && (p.name === undefined || (typeof p.name === "string" && p.name.length <= 200))).slice(0, MAX_PAYLOADS);
  return ok.length ? ok.map((p) => ({ kind: p.kind as PayloadKind, text: p.text as string, ...(p.name ? { name: p.name as string } : {}) })) : undefined;
}
