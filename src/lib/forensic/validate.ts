import { isValidDecimal } from "../audit/money";
import { parseISO } from "../audit/normalize";
import type { ContractTerms, ForensicState, SignalReview } from "../types";

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown, max: number): x is string => typeof x === "string" && x.length <= max;
const dec = (x: unknown): x is string => typeof x === "string" && !x.trim().startsWith("-") && isValidDecimal(x) && x.length <= 24;
const day = (x: unknown): x is string => typeof x === "string" && parseISO(x) !== null;
const id = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9_:-]{0,119}$/.test(x);
const cur = (x: unknown): x is string => typeof x === "string" && /^[A-Z]{3}$/.test(x);
const safe = (k: string) => k !== "__proto__" && k !== "constructor" && k !== "prototype" && k.length <= 120;
export const MAX_FORENSIC = { caps: 50, bands: 50, reviews: 5000 } as const;

function terms(x: unknown): ContractTerms | null {
  if (!isObj(x) || !cur(x.currency)) return null;
  const t: ContractTerms = { currency: x.currency };
  if (Array.isArray(x.caps)) {
    const caps = x.caps.slice(0, MAX_FORENSIC.caps).filter((c): c is Obj => isObj(c) && id(c.id) && str(c.match, 120) && c.match.trim() !== "" && dec(c.maxUnitPrice))
      .map((c) => ({ id: c.id as string, match: (c.match as string).trim(), maxUnitPrice: c.maxUnitPrice as string, ...(str(c.unit, 30) && c.unit ? { unit: c.unit } : {}), ...(day(c.validFrom) ? { validFrom: c.validFrom } : {}), ...(day(c.validTo) ? { validTo: c.validTo } : {}), ...(str(c.note, 200) && c.note ? { note: c.note } : {}) }));
    if (caps.length) t.caps = caps;
  }
  if (Array.isArray(x.bands)) {
    const bands = x.bands.slice(0, MAX_FORENSIC.bands).filter((b): b is Obj => isObj(b) && id(b.id) && str(b.match, 120) && b.match.trim() !== "" && dec(b.fromQty) && dec(b.maxUnitPrice))
      .map((b) => ({ id: b.id as string, match: (b.match as string).trim(), fromQty: b.fromQty as string, maxUnitPrice: b.maxUnitPrice as string }));
    if (bands.length) t.bands = bands;
  }
  if (isObj(x.escalation) && typeof x.escalation.maxPct === "string" && /^\d{1,3}(\.\d{1,2})?$/.test(x.escalation.maxPct)) {
    const d = x.escalation.afterDays;
    t.escalation = { maxPct: x.escalation.maxPct, ...(typeof d === "number" && Number.isInteger(d) && d >= 1 && d <= 3650 ? { afterDays: d } : {}) };
  }
  if (dec(x.maxInvoiceTotal)) t.maxInvoiceTotal = x.maxInvoiceTotal;
  if (day(x.noticeGivenOn)) t.noticeGivenOn = x.noticeGivenOn;
  return t;
}
function review(x: unknown): SignalReview | null {
  if (!isObj(x) || !str(x.sig, 40) || !/^[0-9a-z]{4,40}$/.test(x.sig) || (x.decision !== "cleared" && x.decision !== "escalated") || !day(x.on)) return null;
  return { sig: x.sig, decision: x.decision, on: x.on, ...(str(x.note, 300) && x.note ? { note: x.note } : {}) };
}
const amounts = (x: unknown): Record<string, string> | undefined => {
  if (!isObj(x)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(x)) if (cur(k) && dec(v)) out[k] = v;
  return Object.keys(out).length ? out : undefined;
};

/** Keeps what is valid in saved forensic data and counts what it had to drop. Terms for a deleted vendor are dropped. */
export function cleanForensic(x: unknown, vendorIds: Set<string>): { forensic?: ForensicState; dropped: number } {
  if (x === undefined) return { dropped: 0 };
  if (!isObj(x)) return { dropped: 1 };
  let dropped = 0;
  const f: ForensicState = {};
  if (isObj(x.terms)) {
    const t: Record<string, ContractTerms> = {};
    for (const [k, v] of Object.entries(x.terms)) { const c = safe(k) && vendorIds.has(k) ? terms(v) : null; if (c) t[k] = c; else dropped++; }
    if (Object.keys(t).length) f.terms = t;
  }
  if (isObj(x.reviews)) {
    const r: Record<string, SignalReview> = {};
    for (const [k, v] of Object.entries(x.reviews)) { const c = safe(k) && Object.keys(r).length < MAX_FORENSIC.reviews ? review(v) : null; if (c) r[k] = c; else dropped++; }
    if (Object.keys(r).length) f.reviews = r;
  }
  const th = amounts(x.thresholds), hv = amounts(x.highValue);
  if (th) f.thresholds = th;
  if (hv) f.highValue = hv;
  return Object.keys(f).length ? { forensic: f, dropped } : { dropped };
}
