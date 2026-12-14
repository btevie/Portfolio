import type { AuditFinding, Confidence, Invoice, InvoiceLineItem, RuleId, Severity } from "../../types";
import { D, formatMoney } from "../money";
import { DAY, daysBetween, normalizeDescription, parseISO } from "../normalize";
import { makeFinding } from "../rules/util";

/** A service period read from a line's text. `days` counts both ends (1 Oct to 31 Oct is 31 days). */
export interface Period { start: number; end: number; days: number }

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, januari: 1, feb: 2, february: 2, februari: 2, mar: 3, march: 3, maart: 3, mrt: 3, apr: 4, april: 4, may: 5, mei: 5,
  jun: 6, june: 6, juni: 6, jul: 7, july: 7, juli: 7, aug: 8, august: 8, augustus: 8, sep: 9, sept: 9, september: 9,
  oct: 10, okt: 10, october: 10, oktober: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const SEP = String.raw`\s*(?:to|until|through|thru|t\/m|tot|-|–|—)\s*`;
const ISO_RX = new RegExp(String.raw`(\d{4})-(\d{2})-(\d{2})${SEP}(\d{4})-(\d{2})-(\d{2})`, "i");
const EU_RX = new RegExp(String.raw`(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})${SEP}(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})`, "i");
const TXT_RX = new RegExp(String.raw`(\d{1,2})\s+([a-z]{3,9})\.?(?:\s+(\d{4}))?${SEP}(\d{1,2})\s+([a-z]{3,9})\.?\s+(\d{4})`, "i");

const ms = (y: number, m: number, d: number): number | null => parseISO(`${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);

/** The first date range in `text`, as a period, or null. Day-first for numeric dates, like the dates rule. */
export function parsePeriod(text: string): Period | null {
  let s: number | null = null, e: number | null = null;
  let m = ISO_RX.exec(text);
  if (m) { s = ms(+m[1], +m[2], +m[3]); e = ms(+m[4], +m[5], +m[6]); }
  else if ((m = EU_RX.exec(text))) { s = ms(+m[3], +m[2], +m[1]); e = ms(+m[6], +m[5], +m[4]); }
  else if ((m = TXT_RX.exec(text))) {
    const sm = MONTHS[m[2].toLowerCase()], em = MONTHS[m[5].toLowerCase()];
    if (sm && em) {
      const ey = +m[6], sy = m[3] ? +m[3] : sm > em ? ey - 1 : ey;
      s = ms(sy, sm, +m[1]); e = ms(ey, em, +m[4]);
    }
  }
  if (s === null || e === null || e < s) return null;
  return { start: s, end: e, days: daysBetween(s, e) + 1 };
}

/** Description with its date range, bracketed notes and plan-change words removed: the service the line is about. */
const SERVICE_CACHE = new Map<string, string>();
export function serviceKey(description: string): string {
  const hit = SERVICE_CACHE.get(description);
  if (hit !== undefined) return hit;
  const out = computeServiceKey(description);
  if (SERVICE_CACHE.size >= 20_000) SERVICE_CACHE.clear();
  SERVICE_CACHE.set(description, out);
  return out;
}
function computeServiceKey(description: string): string {
  return normalizeDescription(
    description.replace(ISO_RX, " ").replace(EU_RX, " ").replace(TXT_RX, " ").replace(/\([^)]*\)/g, " ")
      .replace(/\b(pro[- ]?rat(a|ed|ion)|naar rato|mid[- ]cycle|part[- ]period|upgrade|downgrade|plan change|promo(tional)?|introductory)\b/gi, " "),
  );
}

export const addDays = (t: number, n: number): number => t + n * DAY;
export const daysInMonth = (t: number): number => { const d = new Date(t); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); };
export const isoOf = (t: number): string => new Date(t).toISOString().slice(0, 10);
export const median = (v: number[]): number => { const s = [...v].sort((a, b) => a - b); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

export interface Spec {
  ruleId: RuleId;
  key: string;
  title: string;
  explanation: string;
  expected: string;
  actual: string;
  difference?: string;
  evidence: string[];
  confidence: Confidence;
  why: string;
  uncertainty: string;
  action: string;
  amount?: string;
  severity?: Severity;
  likelyError?: boolean;
}

/** Every tactic finding is a REVIEW_NEEDED anomaly unless the maths alone proves it. Keys are prefixed so they never clash with another detector. */
export function tactic(inv: Invoice, s: Spec): AuditFinding {
  const amt = s.amount ?? "0.00";
  return makeFinding(inv, {
    ruleId: s.ruleId, key: `tactic-${s.key}`, classification: s.likelyError ? "LIKELY_ERROR" : "REVIEW_NEEDED",
    severity: s.severity ?? (s.confidence === "high" ? "high" : "medium"),
    title: s.title, explanation: s.explanation, expected: s.expected, actual: s.actual,
    difference: s.difference ?? formatMoney(amt, inv.currency, { signed: true }),
    evidence: s.evidence, confidence: s.confidence, confidenceReason: s.why, uncertainty: s.uncertainty, recommendedAction: s.action, amountAtRisk: amt,
  });
}

interface LineIndex { byKey: Map<string, InvoiceLineItem> }
const lineIdx = new WeakMap<Invoice, LineIndex>();
/** A bill's lines by normalised description (first one wins), built once: later bills look every earlier bill up again and again. */
export function lineIndex(inv: Invoice): Map<string, InvoiceLineItem> {
  let hit = lineIdx.get(inv);
  if (!hit) {
    const byKey = new Map<string, InvoiceLineItem>();
    for (const l of inv.lineItems) { const k = normalizeDescription(l.description); if (!byKey.has(k)) byKey.set(k, l); }
    lineIdx.set(inv, (hit = { byKey }));
  }
  return hit.byKey;
}

export interface DatedLine { l: InvoiceLineItem; p: Period; key: string }
const periodIdx = new WeakMap<Invoice, DatedLine[]>();
/** The lines of a bill that print a service period, with their service key; read once per bill. */
export function periodsOf(inv: Invoice): DatedLine[] {
  let hit = periodIdx.get(inv);
  if (!hit) {
    hit = [];
    for (const l of inv.lineItems) { const p = parsePeriod(l.description); if (p) hit.push({ l, p, key: serviceKey(l.description) }); }
    periodIdx.set(inv, hit);
  }
  return hit;
}

const svcIdx = new WeakMap<Invoice, Map<string, InvoiceLineItem>>();
/** A bill's usable item lines (quantity and total above zero) by service key, first one wins. */
export function serviceIndex(inv: Invoice, skip: RegExp): Map<string, InvoiceLineItem> {
  let hit = svcIdx.get(inv);
  if (!hit) {
    hit = new Map();
    for (const x of inv.lineItems) {
      if (x.kind !== "item" || !D(x.quantity).gt(0) || !D(x.total).gt(0) || skip.test(x.description)) continue;
      const k = serviceKey(x.description);
      if (!hit.has(k)) hit.set(k, x);
    }
    svcIdx.set(inv, hit);
  }
  return hit;
}
