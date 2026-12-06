import { D, isValidDecimal } from "../audit/money";
import { parseISO } from "../audit/normalize";
import type { Deal, GuardState, Rail, TierSpec } from "../types";

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown, max: number): x is string => typeof x === "string" && x.length <= max;
const dec = (x: unknown): x is string => typeof x === "string" && !x.trim().startsWith("-") && isValidDecimal(x);
const day = (x: unknown): x is string => typeof x === "string" && x.length === 10 && parseISO(x) !== null;
const id = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9_:-]{0,159}$/.test(x);
const RAILS = new Set(["apple", "google", "paypal", "direct_debit", "card", "other"]);
export const MAX_DEALS = 500;

function tier(x: unknown): TierSpec | undefined {
  if (!isObj(x)) return undefined;
  const t: TierSpec = {};
  if (str(x.plan, 80) && x.plan) t.plan = x.plan;
  if (dec(x.speedMbps)) t.speedMbps = x.speedMbps;
  if (dec(x.allowance)) t.allowance = x.allowance;
  if (x.unlimited === true) t.unlimited = true;
  return Object.keys(t).length ? t : undefined;
}

function deal(x: unknown, vendorIds: Set<string>): Deal | null {
  if (!isObj(x) || !id(x.id) || !id(x.vendorId) || !vendorIds.has(x.vendorId) || !str(x.vendorName, 200) || !/^[A-Z]{3}$/.test(String(x.currency))) return null;
  if (x.kind !== "discount" && x.kind !== "fee_waiver" && x.kind !== "credit") return null;
  if (!day(x.promisedOn) || !dec(x.amount) || !D(x.amount).gt(0)) return null;
  if (x.kind === "discount" && (!dec(x.referenceTotal) || !D(x.referenceTotal).gt(0))) return null;
  if (x.kind === "fee_waiver" && !(str(x.feeMatch, 80) && x.feeMatch)) return null;
  const d: Deal = { id: x.id, vendorId: x.vendorId, vendorName: x.vendorName, currency: x.currency as string, kind: x.kind, promisedOn: x.promisedOn, amount: x.amount };
  if (dec(x.referenceTotal)) d.referenceTotal = x.referenceTotal;
  if (str(x.feeMatch, 80) && x.feeMatch) d.feeMatch = x.feeMatch;
  const b = tier(x.baseline), o = tier(x.offer);
  if (b) d.baseline = b;
  if (o) d.offer = o;
  for (const k of ["baseMonthly", "newMonthly", "standardMonthly"] as const) if (dec(x[k])) d[k] = x[k] as string;
  if (typeof x.promoMonths === "number" && Number.isInteger(x.promoMonths) && x.promoMonths >= 0 && x.promoMonths <= 120) d.promoMonths = x.promoMonths;
  if (str(x.note, 300) && x.note) d.note = x.note;
  if (id(x.ack)) d.ack = x.ack;
  return d;
}

/** Keeps what is valid in the saved guard data and counts what it had to drop. A deal for a deleted vendor is dropped. */
export function cleanGuard(x: unknown, vendorIds: Set<string>): { guard?: GuardState; dropped: number } {
  if (x === undefined) return { dropped: 0 };
  if (!isObj(x)) return { dropped: 1 };
  let dropped = 0;
  const g: GuardState = {};
  if (Array.isArray(x.deals)) {
    const seen = new Set<string>(), deals: Deal[] = [];
    for (const raw of x.deals) {
      const d = deals.length < MAX_DEALS ? deal(raw, vendorIds) : null;
      if (d && !seen.has(d.id)) { seen.add(d.id); deals.push(d); } else dropped++;
    }
    if (deals.length) g.deals = deals;
  }
  const safeKey = (k: string) => k !== "__proto__" && k !== "constructor" && k.length <= 120;
  if (isObj(x.rails)) {
    const rails: Record<string, Rail> = {};
    for (const [k, v] of Object.entries(x.rails)) { if (safeKey(k) && typeof v === "string" && RAILS.has(v)) rails[k] = v as Rail; else dropped++; }
    if (Object.keys(rails).length) g.rails = rails;
  }
  return { ...(Object.keys(g).length ? { guard: g } : {}), dropped };
}
